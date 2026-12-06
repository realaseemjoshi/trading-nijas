import { Router } from 'express';
import {
  fetchCandlesAndMetadata,
  fetchMarketDepth,
  getInstrumentsWithLiveState,
  getMarketProviderStatus,
} from './marketService.ts';
import { broadcastWsEvent } from './realtimeHub.ts';
import { AuthenticatedRequest, requireAuth } from './security.ts';
import { readState, updateState } from './store.ts';
import {
  TradingValidationError,
  closePositionTransactional,
  computePortfolioSnapshot,
  placeOrderTransactional,
  resetPaperAccountTransactional,
} from './tradingEngine.ts';
import type { OrderSide, OrderType, Timeframe } from './types.ts';

const VALID_TIMEFRAMES: Timeframe[] = ['1M', '5M', '15M', '30M', '1H', '4H', '1D', '1W'];

export function createTradingRouter(): Router {
  const router = Router();

  // Authenticated real-time market catalog (fetches live available quotes)
  router.get('/market/instruments', requireAuth, async (_req, res) => {
    const instruments = await getInstrumentsWithLiveState();
    res.json({
      provider: getMarketProviderStatus(),
      instruments,
    });
  });

  // Real Level-2 market depth when the active provider supports it
  router.get('/market/depth/:symbol', requireAuth, async (req, res) => {
    const symbol = decodeURIComponent(String(req.params.symbol));
    const depth = await fetchMarketDepth(symbol);
    res.json(depth);
  });

  // Historical OHLCV candles from configured real market-data adapters
  router.get('/market/candles/:symbol', requireAuth, async (req, res) => {
    const symbol = decodeURIComponent(String(req.params.symbol));
    const tfRaw = String(req.query.timeframe || '15M').toUpperCase();
    const timeframe: Timeframe = VALID_TIMEFRAMES.includes(tfRaw as Timeframe)
      ? (tfRaw as Timeframe)
      : '15M';

    const result = await fetchCandlesAndMetadata(symbol, timeframe);
    if (!result) {
      return res.status(404).json({ error: 'Instrument not found.' });
    }

    res.json({
      provider: getMarketProviderStatus(),
      instrument: result.instrument,
      timeframe: result.timeframe,
      candles: result.candles,
      error: result.error,
    });
  });

  // Portfolio & Dashboard summary (real trades only — empty equityCurve when zero trades)
  router.get('/portfolio', requireAuth, async (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.id;
    const liveInstruments = await getInstrumentsWithLiveState();
    const liveMap = new Map(liveInstruments.map((i) => [i.symbol, i]));

    const state = await readState();
    const hydratedState = {
      ...state,
      instruments: state.instruments.map((inst) => {
        const live = liveMap.get(inst.symbol);
        return live ? { ...live, candles: inst.candles } : inst;
      }),
    };

    const snapshot = computePortfolioSnapshot(hydratedState, userId);

    const openPositions = hydratedState.positions.filter(
      (p) => p.userId === userId && p.status === 'open'
    );
    const closedPositions = hydratedState.positions.filter(
      (p) => p.userId === userId && p.status === 'closed'
    );
    const orders = hydratedState.orders.filter((o) => o.userId === userId).slice(0, 60);
    const trades = hydratedState.trades.filter((t) => t.userId === userId).slice(0, 60);
    const transactions = hydratedState.accountTransactions
      .filter((t) => t.userId === userId)
      .slice(0, 60);

    // Never manufacture a synthetic multi-point curve when the user has zero trading activity
    let equityCurve: { label: string; equity: number }[] = [];
    if (closedPositions.length > 0 || openPositions.length > 0) {
      let running = snapshot.account.initialBalance;
      const closedChronological = [...closedPositions].reverse();
      equityCurve = [
        { label: 'Start', equity: snapshot.account.initialBalance },
        ...closedChronological.map((p, idx) => {
          running = Number((running + (p.realizedPnl ?? 0)).toFixed(2));
          return { label: `#${idx + 1} ${p.symbol}`, equity: running };
        }),
        ...(openPositions.length > 0
          ? [{ label: 'Live Mark', equity: snapshot.equity }]
          : []),
      ];
    }

    res.json({
      snapshot,
      openPositions,
      closedPositions,
      orders,
      trades,
      transactions,
      equityCurve,
    });
  });

  // Place Order (Market / Limit / Stop / Stop-Limit)
  router.post('/orders', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const symbol = String(req.body?.symbol ?? '').trim();
      const side = req.body?.side as OrderSide;
      const type = req.body?.type as OrderType;
      const qty = Number(req.body?.qty);
      const limitPrice =
        req.body?.limitPrice !== undefined && req.body?.limitPrice !== ''
          ? Number(req.body.limitPrice)
          : undefined;
      const stopPrice =
        req.body?.stopPrice !== undefined && req.body?.stopPrice !== ''
          ? Number(req.body.stopPrice)
          : undefined;
      const stopLoss =
        req.body?.stopLoss !== undefined && req.body?.stopLoss !== ''
          ? Number(req.body.stopLoss)
          : undefined;
      const takeProfit =
        req.body?.takeProfit !== undefined && req.body?.takeProfit !== ''
          ? Number(req.body.takeProfit)
          : undefined;

      if (side !== 'buy' && side !== 'sell') {
        return res.status(400).json({ error: 'Order side must be buy or sell.' });
      }
      if (
        type !== 'market' &&
        type !== 'limit' &&
        type !== 'stop' &&
        type !== 'stop_limit'
      ) {
        return res.status(400).json({ error: 'Unsupported order type.' });
      }

      const result = await placeOrderTransactional({
        userId: req.authUser!.id,
        symbol,
        side,
        type,
        qty,
        limitPrice,
        stopPrice,
        stopLoss,
        takeProfit,
      });

      res.status(201).json(result);
    } catch (err) {
      if (err instanceof TradingValidationError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      res.status(500).json({ error: 'Order execution failed.' });
    }
  });

  // Modify pending order parameters (limitPrice, stopPrice, stopLoss, takeProfit)
  router.patch('/orders/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    const orderId = String(req.params.id);
    const limitPrice =
      req.body?.limitPrice !== undefined && req.body?.limitPrice !== '' && req.body?.limitPrice !== null
        ? Number(req.body.limitPrice)
        : undefined;
    const stopPrice =
      req.body?.stopPrice !== undefined && req.body?.stopPrice !== '' && req.body?.stopPrice !== null
        ? Number(req.body.stopPrice)
        : undefined;
    const stopLoss =
      req.body?.stopLoss !== undefined && req.body?.stopLoss !== '' && req.body?.stopLoss !== null
        ? Number(req.body.stopLoss)
        : undefined;
    const takeProfit =
      req.body?.takeProfit !== undefined && req.body?.takeProfit !== '' && req.body?.takeProfit !== null
        ? Number(req.body.takeProfit)
        : undefined;

    for (const val of [limitPrice, stopPrice, stopLoss, takeProfit]) {
      if (val !== undefined && (!Number.isFinite(val) || val <= 0)) {
        return res.status(400).json({ error: 'Order prices must be positive numbers.' });
      }
    }

    const updated = await updateState((draft) => {
      const ord = draft.orders.find(
        (o) =>
          o.id === orderId &&
          o.userId === req.authUser!.id &&
          o.status === 'pending'
      );
      if (!ord) return null;
      if (req.body?.limitPrice !== undefined) ord.limitPrice = limitPrice;
      if (req.body?.stopPrice !== undefined) ord.stopPrice = stopPrice;
      if (req.body?.stopLoss !== undefined) ord.stopLoss = stopLoss;
      if (req.body?.takeProfit !== undefined) ord.takeProfit = takeProfit;
      ord.updatedAt = new Date().toISOString();
      return ord;
    });
    if (!updated) {
      return res.status(404).json({ error: 'Pending order not found.' });
    }
    res.json({ order: updated });
  });

  // Modify SL/TP on open position
  router.patch('/positions/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    const posId = String(req.params.id);
    const stopLoss =
      req.body?.stopLoss !== undefined && req.body?.stopLoss !== '' && req.body?.stopLoss !== null
        ? Number(req.body.stopLoss)
        : undefined;
    const takeProfit =
      req.body?.takeProfit !== undefined && req.body?.takeProfit !== '' && req.body?.takeProfit !== null
        ? Number(req.body.takeProfit)
        : undefined;

    for (const val of [stopLoss, takeProfit]) {
      if (val !== undefined && (!Number.isFinite(val) || val <= 0)) {
        return res.status(400).json({ error: 'Stop Loss and Take Profit must be positive numbers.' });
      }
    }

    const updated = await updateState((draft) => {
      const pos = draft.positions.find(
        (p) => p.id === posId && p.userId === req.authUser!.id && p.status === 'open'
      );
      if (!pos) return null;
      if (req.body?.stopLoss !== undefined) pos.stopLoss = stopLoss;
      if (req.body?.takeProfit !== undefined) pos.takeProfit = takeProfit;
      return pos;
    });

    if (!updated) {
      return res.status(404).json({ error: 'Open position not found.' });
    }
    res.json({ position: updated });
  });

  // Cancel pending order
  router.delete('/orders/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    const orderId = String(req.params.id);
    const cancelled = await updateState((draft) => {
      const ord = draft.orders.find(
        (o) =>
          o.id === orderId &&
          o.userId === req.authUser!.id &&
          o.status === 'pending'
      );
      if (!ord) return null;
      ord.status = 'cancelled';
      ord.updatedAt = new Date().toISOString();
      return ord;
    });
    if (!cancelled) {
      return res.status(404).json({ error: 'Pending order not found.' });
    }
    res.json({ order: cancelled });
  });

  // Close open position
  router.post(
    '/positions/:id/close',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await closePositionTransactional(
          req.authUser!.id,
          String(req.params.id)
        );
        broadcastWsEvent(
          { type: 'leaderboard:updated', closedAt: new Date().toISOString() },
          { requireAuth: true }
        );
        res.json(result);
      } catch (err) {
        if (err instanceof TradingValidationError) {
          return res.status(err.statusCode).json({ error: err.message });
        }
        res.status(500).json({ error: 'Unable to close position.' });
      }
    }
  );

  // Controlled Paper Account Reset
  router.post(
    '/account/reset',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      if (req.body?.confirm !== true) {
        return res
          .status(400)
          .json({ error: 'Explicit confirmation is required to reset your paper account.' });
      }
      const snapshot = await resetPaperAccountTransactional(req.authUser!.id);
      res.json({ snapshot });
    }
  );

  // Watchlists CRUD
  router.get('/watchlists', requireAuth, async (req: AuthenticatedRequest, res) => {
    const state = await readState();
    const watchlists = state.watchlists.filter(
      (w) => w.userId === req.authUser!.id
    );
    res.json({ watchlists });
  });

  router.post('/watchlists', requireAuth, async (req: AuthenticatedRequest, res) => {
    const name = String(req.body?.name ?? '').trim();
    if (name.length < 2 || name.length > 36) {
      return res
        .status(400)
        .json({ error: 'Watchlist name must be 2–36 characters.' });
    }

    const watchlist = await updateState((draft) => {
      const wl = {
        id: `wl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        userId: req.authUser!.id,
        name,
        items: [],
        createdAt: new Date().toISOString(),
      };
      draft.watchlists.push(wl);
      return wl;
    });
    res.status(201).json({ watchlist });
  });

  router.delete(
    '/watchlists/:id',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const id = String(req.params.id);
      const removed = await updateState((draft) => {
        const idx = draft.watchlists.findIndex(
          (w) => w.id === id && w.userId === req.authUser!.id
        );
        if (idx === -1) return 'missing' as const;
        const userLists = draft.watchlists.filter(
          (w) => w.userId === req.authUser!.id
        );
        if (userLists.length <= 1) {
          return 'last' as const;
        }
        draft.watchlists.splice(idx, 1);
        return 'ok' as const;
      });
      if (removed === 'last') {
        return res
          .status(400)
          .json({ error: 'At least one watchlist must remain.' });
      }
      if (removed === 'missing') {
        return res.status(404).json({ error: 'Watchlist not found.' });
      }
      res.json({ ok: true });
    }
  );

  router.post(
    '/watchlists/:id/items',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const id = String(req.params.id);
      const symbol = String(req.body?.symbol ?? '').trim();
      const updated = await updateState((draft) => {
        if (!draft.instruments.some((i) => i.symbol === symbol)) {
          return { err: 'Instrument not found.', status: 404 };
        }
        const wl = draft.watchlists.find(
          (w) => w.id === id && w.userId === req.authUser!.id
        );
        if (!wl) return { err: 'Watchlist not found.', status: 404 };
        if (!wl.items.some((it) => it.symbol === symbol)) {
          wl.items.push({
            symbol,
            sortOrder: wl.items.length,
            addedAt: new Date().toISOString(),
          });
        }
        return { watchlist: wl };
      });
      if ('err' in updated) {
        return res.status(updated.status ?? 400).json({ error: updated.err });
      }
      res.json(updated);
    }
  );

  router.patch(
    '/watchlists/:id/reorder',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const id = String(req.params.id);
      const symbols = Array.isArray(req.body?.symbols)
        ? req.body.symbols.map((s: unknown) => String(s))
        : [];
      const updated = await updateState((draft) => {
        const wl = draft.watchlists.find(
          (w) => w.id === id && w.userId === req.authUser!.id
        );
        if (!wl) return null;
        const existingMap = new Map(wl.items.map((it) => [it.symbol, it]));
        const nextItems = symbols
          .filter((s: string) => existingMap.has(s))
          .map((s: string, idx: number) => ({
            ...existingMap.get(s)!,
            sortOrder: idx,
          }));
        wl.items = nextItems;
        return wl;
      });
      if (!updated) {
        return res.status(404).json({ error: 'Watchlist not found.' });
      }
      res.json({ watchlist: updated });
    }
  );

  router.delete(
    '/watchlists/:id/items/:symbol',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const id = String(req.params.id);
      const symbol = decodeURIComponent(String(req.params.symbol));
      const updated = await updateState((draft) => {
        const wl = draft.watchlists.find(
          (w) => w.id === id && w.userId === req.authUser!.id
        );
        if (!wl) return null;
        wl.items = wl.items
          .filter((it) => it.symbol !== symbol)
          .map((it, idx) => ({ ...it, sortOrder: idx }));
        return wl;
      });
      if (!updated) {
        return res.status(404).json({ error: 'Watchlist not found.' });
      }
      res.json({ watchlist: updated });
    }
  );

  // Price Alerts
  router.get('/alerts', requireAuth, async (req: AuthenticatedRequest, res) => {
    const state = await readState();
    res.json({
      alerts: state.priceAlerts.filter((a) => a.userId === req.authUser!.id),
    });
  });

  router.post('/alerts', requireAuth, async (req: AuthenticatedRequest, res) => {
    const symbol = String(req.body?.symbol ?? '').trim();
    const condition = req.body?.condition;
    const targetPrice = Number(req.body?.targetPrice);
    if (
      (condition !== 'above' && condition !== 'below') ||
      !Number.isFinite(targetPrice) ||
      targetPrice <= 0
    ) {
      return res.status(400).json({ error: 'Valid condition and target price required.' });
    }

    const alert = await updateState((draft) => {
      if (!draft.instruments.some((i) => i.symbol === symbol)) return null;
      const item = {
        id: `alt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        userId: req.authUser!.id,
        symbol,
        condition: condition as 'above' | 'below',
        targetPrice,
        triggered: false,
        createdAt: new Date().toISOString(),
      };
      draft.priceAlerts.unshift(item);
      return item;
    });

    if (!alert) {
      return res.status(404).json({ error: 'Instrument not found.' });
    }
    res.status(201).json({ alert });
  });

  router.delete('/alerts/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id);
    await updateState((draft) => {
      draft.priceAlerts = draft.priceAlerts.filter(
        (a) => !(a.id === id && a.userId === req.authUser!.id)
      );
    });
    res.json({ ok: true });
  });

  // Chart Drawings
  router.get('/drawings', requireAuth, async (req: AuthenticatedRequest, res) => {
    const symbol = req.query.symbol ? String(req.query.symbol) : undefined;
    const state = await readState();
    const drawings = state.drawings.filter(
      (d) =>
        d.userId === req.authUser!.id && (!symbol || d.symbol === symbol)
    );
    res.json({ drawings });
  });

  router.post('/drawings', requireAuth, async (req: AuthenticatedRequest, res) => {
    const symbol = String(req.body?.symbol ?? '').trim();
    const kind = req.body?.kind;
    const p1 = req.body?.p1;
    const p2 = req.body?.p2;
    if (
      !['horizontal', 'trendline', 'fibonacci', 'rectangle'].includes(kind) ||
      typeof p1?.price !== 'number' ||
      typeof p1?.index !== 'number'
    ) {
      return res.status(400).json({ error: 'Invalid drawing coordinates.' });
    }

    const drawing = await updateState((draft) => {
      const item = {
        id: `drw-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        userId: req.authUser!.id,
        symbol,
        kind: kind as 'horizontal' | 'trendline' | 'fibonacci' | 'rectangle',
        p1: {
          index: p1.index,
          price: Number(p1.price.toFixed(6)),
          timestamp: typeof p1.timestamp === 'number' ? p1.timestamp : undefined,
        },
        p2:
          p2 && typeof p2.price === 'number' && typeof p2.index === 'number'
            ? {
                index: p2.index,
                price: Number(p2.price.toFixed(6)),
                timestamp: typeof p2.timestamp === 'number' ? p2.timestamp : undefined,
              }
            : undefined,
        color:
          typeof req.body?.color === 'string'
            ? req.body.color.slice(0, 24)
            : undefined,
        label: req.body?.label ? String(req.body.label).slice(0, 32) : undefined,
        createdAt: new Date().toISOString(),
      };
      draft.drawings.push(item);
      return item;
    });
    res.status(201).json({ drawing });
  });

  router.delete(
    '/drawings/symbol/:symbol',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const symbol = decodeURIComponent(String(req.params.symbol));
      await updateState((draft) => {
        draft.drawings = draft.drawings.filter(
          (d) => !(d.symbol === symbol && d.userId === req.authUser!.id)
        );
      });
      res.json({ ok: true });
    }
  );

  router.delete(
    '/drawings/:id',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const id = String(req.params.id);
      await updateState((draft) => {
        draft.drawings = draft.drawings.filter(
          (d) => !(d.id === id && d.userId === req.authUser!.id)
        );
      });
      res.json({ ok: true });
    }
  );

  return router;
}
