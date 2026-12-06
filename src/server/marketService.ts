import {
  getLatestQuoteForSymbol,
  getMarketCandles,
  getMarketDepth,
  getProviderHealthSummary,
  refreshAllAvailableQuotes,
  type LiveQuoteUpdate,
} from './marketAdapter.ts';
import { readState, updateState } from './store.ts';
import type { Instrument, Timeframe } from './types.ts';

export function getMarketProviderStatus() {
  return getProviderHealthSummary();
}

export async function fetchMarketDepth(symbol: string) {
  return getMarketDepth(symbol);
}

function applyQuoteToInstrument(inst: Instrument, q: LiveQuoteUpdate): Instrument {
  return {
    ...inst,
    price: q.price,
    prevClose: q.prevClose,
    changePct: q.changePct,
    high24h: q.high24h,
    low24h: q.low24h,
    volume: q.volume,
    feedStatus: q.feedStatus,
    providerName: q.providerName,
    feedTier: q.feedTier,
    dataTimestamp: q.dataTimestamp,
    sessionNote: q.sessionNote,
  };
}

export async function getInstrumentsWithLiveState(): Promise<
  Omit<Instrument, 'candles'>[]
> {
  const quotes = await refreshAllAvailableQuotes();
  const qMap = new Map(quotes.map((q) => [q.symbol, q]));
  const state = await readState();

  return state.instruments.map(({ candles: _c, ...rest }) => {
    const live = qMap.get(rest.symbol);
    if (!live) {
      return rest;
    }
    const merged = applyQuoteToInstrument({ ...rest, candles: [] }, live);
    const { candles: _unused, ...summary } = merged;
    return summary;
  });
}

export async function fetchCandlesAndMetadata(symbol: string, timeframe: Timeframe) {
  const result = await getMarketCandles(symbol, timeframe);
  const state = await readState();
  const baseInst = state.instruments.find((i) => i.symbol === symbol);
  if (!baseInst) return null;

  const live = await getLatestQuoteForSymbol(symbol);
  const merged = live
    ? applyQuoteToInstrument(baseInst, live)
    : {
        ...baseInst,
        feedStatus: result.feedStatus,
        providerName: result.providerName,
        feedTier: result.feedTier,
        dataTimestamp: result.dataTimestamp,
        sessionNote: result.sessionNote,
      };

  const { candles: _unused, ...instrument } = merged;
  return {
    instrument,
    candles: result.candles,
    timeframe,
    error: result.error,
  };
}

/**
 * Evaluates pending Limit / Stop orders and user Price Alerts ONLY when a real,
 * verified market tick arrives from a live upstream provider. Never fabricates prices.
 */
export async function processRealMarketTick(update: LiveQuoteUpdate): Promise<{
  quote: LiveQuoteUpdate;
  triggeredAlerts: { userId: string; symbol: string; price: number }[];
}> {
  const nextPrice = update.price;
  if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
    return { quote: update, triggeredAlerts: [] };
  }

  return updateState((draft) => {
    const triggeredAlerts: { userId: string; symbol: string; price: number }[] = [];
    const inst = draft.instruments.find((i) => i.symbol === update.symbol);

    if (inst) {
      inst.price = update.price;
      inst.prevClose = update.prevClose;
      inst.changePct = update.changePct;
      inst.high24h = update.high24h;
      inst.low24h = update.low24h;
      inst.volume = update.volume;
      inst.feedStatus = update.feedStatus;
      inst.providerName = update.providerName;
      inst.feedTier = update.feedTier;
      inst.dataTimestamp = update.dataTimestamp;
      inst.sessionNote = update.sessionNote;
    }

    // Evaluate user price alerts strictly against genuine provider price
    for (const alert of draft.priceAlerts) {
      if (alert.triggered || alert.symbol !== update.symbol) continue;
      const hit =
        (alert.condition === 'above' && nextPrice >= alert.targetPrice) ||
        (alert.condition === 'below' && nextPrice <= alert.targetPrice);
      if (hit) {
        alert.triggered = true;
        triggeredAlerts.push({
          userId: alert.userId,
          symbol: update.symbol,
          price: nextPrice,
        });
        draft.notifications.unshift({
          id: `not-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          userId: alert.userId,
          title: `Price Alert: ${update.symbol}`,
          body: `${update.symbol} reached $${nextPrice} (${alert.condition} $${alert.targetPrice}) at ${update.dataTimestamp ?? 'exchange tick'}.`,
          read: false,
          createdAt: new Date().toISOString(),
        });
      }
    }

    // Evaluate pending Limit/Stop orders strictly against genuine provider price
    for (const order of draft.orders) {
      if (order.status !== 'pending' || order.symbol !== update.symbol) continue;
      let shouldFill = false;
      let fillPrice = nextPrice;

      if (order.type === 'limit' && order.limitPrice !== undefined) {
        if (
          (order.side === 'buy' && nextPrice <= order.limitPrice) ||
          (order.side === 'sell' && nextPrice >= order.limitPrice)
        ) {
          shouldFill = true;
          fillPrice = order.limitPrice;
        }
      } else if (order.type === 'stop' && order.stopPrice !== undefined) {
        if (
          (order.side === 'buy' && nextPrice >= order.stopPrice) ||
          (order.side === 'sell' && nextPrice <= order.stopPrice)
        ) {
          shouldFill = true;
          fillPrice = nextPrice;
        }
      } else if (
        order.type === 'stop_limit' &&
        order.stopPrice !== undefined &&
        order.limitPrice !== undefined
      ) {
        const stopHit =
          (order.side === 'buy' && nextPrice >= order.stopPrice) ||
          (order.side === 'sell' && nextPrice <= order.stopPrice);
        const limitOk =
          (order.side === 'buy' && nextPrice <= order.limitPrice) ||
          (order.side === 'sell' && nextPrice >= order.limitPrice);
        if (stopHit && limitOk) {
          shouldFill = true;
          fillPrice = order.limitPrice;
        }
      }

      if (shouldFill) {
        const account = draft.accounts.find((a) => a.id === order.accountId);
        const notional = order.qty * fillPrice;
        const fee = Number(Math.max(0.1, notional * 0.0005).toFixed(2));
        if (account && account.cashBalance >= notional + fee) {
          account.cashBalance = Number((account.cashBalance - notional - fee).toFixed(2));
          account.totalFeesPaid = Number((account.totalFeesPaid + fee).toFixed(2));
          account.updatedAt = new Date().toISOString();

          order.status = 'filled';
          order.filledPrice = fillPrice;
          order.feePaid = fee;
          order.updatedAt = new Date().toISOString();

          const posId = `pos-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          draft.positions.unshift({
            id: posId,
            accountId: account.id,
            userId: order.userId,
            symbol: order.symbol,
            side: order.side,
            qty: order.qty,
            entryPrice: fillPrice,
            stopLoss: order.stopLoss,
            takeProfit: order.takeProfit,
            riskPct: order.riskPct,
            openedAt: new Date().toISOString(),
            status: 'open',
          });

          draft.trades.unshift({
            id: `trd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            accountId: account.id,
            userId: order.userId,
            orderId: order.id,
            positionId: posId,
            symbol: order.symbol,
            side: order.side,
            qty: order.qty,
            price: fillPrice,
            fee,
            executedAt: new Date().toISOString(),
          });
        }
      }
    }

    return { quote: update, triggeredAlerts };
  });
}
