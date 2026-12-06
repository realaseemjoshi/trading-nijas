import { getLatestQuoteForSymbol } from './marketAdapter.ts';
import { syncProgressionMetrics } from './progression.ts';
import { appendAuditLog, updateState } from './store.ts';
import type { DatabaseState, OrderSide, OrderType, PaperAccount, Position } from './types.ts';

export const COMMISSION_RATE = 0.0005; // 0.05% per execution side
export const MIN_FEE_USD = 0.1;

export function calculateCommission(notional: number): number {
  return Number(Math.max(MIN_FEE_USD, notional * COMMISSION_RATE).toFixed(2));
}

export function computePortfolioSnapshot(
  state: DatabaseState,
  userId: string
): {
  account: PaperAccount;
  equity: number;
  unrealizedPnl: number;
  exposure: number;
  buyingPower: number;
  openPositionsCount: number;
  closedTradesCount: number;
  winRate: number;
  hasStaleMarks: boolean;
  lastPriceTimestamp: string | null;
} {
  const account = state.accounts.find((a) => a.userId === userId)!;
  const instMap = new Map(state.instruments.map((i) => [i.symbol, i]));
  const openPositions = state.positions.filter(
    (p) => p.userId === userId && p.status === 'open'
  );
  const closedPositions = state.positions.filter(
    (p) => p.userId === userId && p.status === 'closed'
  );

  let unrealizedPnl = 0;
  let lockedCollateral = 0;
  let exposure = 0;
  let hasStaleMarks = false;
  let latestTs: number | null = null;

  for (const pos of openPositions) {
    const inst = instMap.get(pos.symbol);
    const livePrice = inst?.price ?? null;
    if (
      livePrice === null ||
      inst?.feedStatus === 'STALE DATA' ||
      inst?.feedStatus === 'DISCONNECTED' ||
      inst?.feedStatus === 'DATA UNAVAILABLE'
    ) {
      hasStaleMarks = true;
    }
    if (inst?.dataTimestamp) {
      const ms = Date.parse(inst.dataTimestamp);
      if (Number.isFinite(ms) && (latestTs === null || ms > latestTs)) {
        latestTs = ms;
      }
    }
    const mark = livePrice ?? pos.entryPrice;
    const diff = pos.side === 'buy' ? mark - pos.entryPrice : pos.entryPrice - mark;
    unrealizedPnl += diff * pos.qty;
    lockedCollateral += pos.entryPrice * pos.qty;
    exposure += mark * pos.qty;
  }

  const wins = closedPositions.filter((p) => (p.realizedPnl ?? 0) > 0).length;
  const winRate =
    closedPositions.length > 0
      ? Number(((wins / closedPositions.length) * 100).toFixed(1))
      : 0;

  const equity = Number((account.cashBalance + lockedCollateral + unrealizedPnl).toFixed(2));

  return {
    account,
    equity,
    unrealizedPnl: Number(unrealizedPnl.toFixed(2)),
    exposure: Number(exposure.toFixed(2)),
    buyingPower: account.cashBalance,
    openPositionsCount: openPositions.length,
    closedTradesCount: closedPositions.length,
    winRate,
    hasStaleMarks,
    lastPriceTimestamp: latestTs ? new Date(latestTs).toISOString() : null,
  };
}

export interface PlaceOrderInput {
  userId: string;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  qty: number;
  limitPrice?: number;
  stopPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
}

export class TradingValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export async function placeOrderTransactional(input: PlaceOrderInput) {
  if (!Number.isFinite(input.qty) || input.qty <= 0) {
    throw new TradingValidationError('Order quantity must be greater than zero.');
  }
  if (input.type === 'limit' && (!Number.isFinite(input.limitPrice) || (input.limitPrice ?? 0) <= 0)) {
    throw new TradingValidationError('Limit orders require a valid positive limit price.');
  }
  if (
    (input.type === 'stop' || input.type === 'stop_limit') &&
    (!Number.isFinite(input.stopPrice) || (input.stopPrice ?? 0) <= 0)
  ) {
    throw new TradingValidationError('Stop orders require a valid positive stop price.');
  }

  const liveQuote = await getLatestQuoteForSymbol(input.symbol);

  return updateState((draft) => {
    const account = draft.accounts.find((a) => a.userId === input.userId);
    if (!account) {
      throw new TradingValidationError('Paper-trading account not found.', 404);
    }

    const instrument = draft.instruments.find((i) => i.symbol === input.symbol);
    if (!instrument) {
      throw new TradingValidationError(`Instrument ${input.symbol} is not supported.`, 404);
    }

    if (liveQuote) {
      instrument.price = liveQuote.price;
      instrument.prevClose = liveQuote.prevClose;
      instrument.changePct = liveQuote.changePct;
      instrument.high24h = liveQuote.high24h;
      instrument.low24h = liveQuote.low24h;
      instrument.volume = liveQuote.volume;
      instrument.feedStatus = liveQuote.feedStatus;
      instrument.providerName = liveQuote.providerName;
      instrument.feedTier = liveQuote.feedTier;
      instrument.dataTimestamp = liveQuote.dataTimestamp;
      instrument.sessionNote = liveQuote.sessionNote;
    }

    if (
      instrument.price === null ||
      !Number.isFinite(instrument.price) ||
      instrument.feedStatus === 'DATA UNAVAILABLE' ||
      instrument.feedStatus === 'DISCONNECTED'
    ) {
      throw new TradingValidationError(
        `Market data is currently unavailable for ${input.symbol} (${instrument.feedStatus}). Configure provider keys or trade active live pairs.`,
        400
      );
    }

    if (instrument.feedStatus === 'MARKET CLOSED' && input.type === 'market') {
      throw new TradingValidationError(
        `Market is closed for ${input.symbol}. ${instrument.sessionNote}. Place a limit/stop order or trade 24/7 crypto pairs.`,
        400
      );
    }

    const mark = instrument.price;
    const referencePrice =
      input.type === 'market'
        ? mark
        : input.type === 'limit'
          ? input.limitPrice!
          : input.stopPrice!;

    // Validate Stop-Loss / Take-Profit geometry relative to entry
    if (input.stopLoss !== undefined) {
      if (!Number.isFinite(input.stopLoss) || input.stopLoss <= 0) {
        throw new TradingValidationError('Stop-loss must be a positive price.');
      }
      if (input.side === 'buy' && input.stopLoss >= referencePrice) {
        throw new TradingValidationError('Long stop-loss must be below entry price.');
      }
      if (input.side === 'sell' && input.stopLoss <= referencePrice) {
        throw new TradingValidationError('Short stop-loss must be above entry price.');
      }
    }

    if (input.takeProfit !== undefined) {
      if (!Number.isFinite(input.takeProfit) || input.takeProfit <= 0) {
        throw new TradingValidationError('Take-profit must be a positive price.');
      }
      if (input.side === 'buy' && input.takeProfit <= referencePrice) {
        throw new TradingValidationError('Long take-profit must be above entry price.');
      }
      if (input.side === 'sell' && input.takeProfit >= referencePrice) {
        throw new TradingValidationError('Short take-profit must be below entry price.');
      }
    }

    let shouldFillImmediately = false;
    let execPrice = mark;

    if (instrument.feedStatus === 'MARKET CLOSED') {
      // Non-market orders queued while exchange is closed never fill immediately
      shouldFillImmediately = false;
      execPrice = input.type === 'limit' ? input.limitPrice! : input.stopPrice!;
    } else if (input.type === 'market') {
      shouldFillImmediately = true;
      execPrice = mark;
    } else if (input.type === 'limit') {
      if (
        (input.side === 'buy' && mark <= input.limitPrice!) ||
        (input.side === 'sell' && mark >= input.limitPrice!)
      ) {
        shouldFillImmediately = true;
        execPrice = mark;
      } else {
        execPrice = input.limitPrice!;
      }
    } else if (input.type === 'stop') {
      if (
        (input.side === 'buy' && mark >= input.stopPrice!) ||
        (input.side === 'sell' && mark <= input.stopPrice!)
      ) {
        shouldFillImmediately = true;
        execPrice = mark;
      } else {
        execPrice = input.stopPrice!;
      }
    } else if (input.type === 'stop_limit') {
      const stopHit =
        (input.side === 'buy' && mark >= input.stopPrice!) ||
        (input.side === 'sell' && mark <= input.stopPrice!);
      const limitOk =
        (input.side === 'buy' && mark <= input.limitPrice!) ||
        (input.side === 'sell' && mark >= input.limitPrice!);
      if (stopHit && limitOk) {
        shouldFillImmediately = true;
        execPrice = mark;
      } else {
        execPrice = input.limitPrice!;
      }
    }

    const notional = input.qty * execPrice;
    const fee = calculateCommission(notional);

    if (account.cashBalance < notional + fee) {
      throw new TradingValidationError(
        `Insufficient buying power. Required $${(notional + fee).toFixed(2)} (incl. $${fee.toFixed(2)} fee), available $${account.cashBalance.toFixed(2)}.`
      );
    }

    const snapBefore = computePortfolioSnapshot(draft, input.userId);
    const riskDollars =
      input.stopLoss !== undefined ? Math.abs(execPrice - input.stopLoss) * input.qty : undefined;
    const riskPct =
      riskDollars !== undefined && snapBefore.equity > 0
        ? Number(((riskDollars / snapBefore.equity) * 100).toFixed(2))
        : undefined;

    const nowIso = new Date().toISOString();
    const orderId = `ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const order = {
      id: orderId,
      accountId: account.id,
      userId: input.userId,
      symbol: input.symbol,
      side: input.side,
      type: input.type,
      qty: input.qty,
      limitPrice: input.limitPrice,
      stopPrice: input.stopPrice,
      stopLoss: input.stopLoss,
      takeProfit: input.takeProfit,
      riskPct,
      status: shouldFillImmediately ? ('filled' as const) : ('pending' as const),
      filledPrice: shouldFillImmediately ? execPrice : undefined,
      feePaid: shouldFillImmediately ? fee : 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    draft.orders.unshift(order);

    let createdPosition: Position | null = null;

    if (shouldFillImmediately) {
      account.cashBalance = Number((account.cashBalance - notional - fee).toFixed(2));
      account.totalFeesPaid = Number((account.totalFeesPaid + fee).toFixed(2));
      account.updatedAt = nowIso;

      draft.accountTransactions.unshift({
        id: `atx-${Date.now()}-1`,
        accountId: account.id,
        userId: input.userId,
        type: 'trade_debit',
        amount: -Number(notional.toFixed(2)),
        balanceAfter: Number((account.cashBalance + fee).toFixed(2)),
        referenceId: orderId,
        note: `Collateral allocated for ${input.side.toUpperCase()} ${input.qty} ${input.symbol} @ $${execPrice}`,
        createdAt: nowIso,
      });

      draft.accountTransactions.unshift({
        id: `atx-${Date.now()}-2`,
        accountId: account.id,
        userId: input.userId,
        type: 'fee',
        amount: -fee,
        balanceAfter: account.cashBalance,
        referenceId: orderId,
        note: `Execution fee (${(COMMISSION_RATE * 100).toFixed(2)}%) on ${input.symbol}`,
        createdAt: nowIso,
      });

      const posId = `pos-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      createdPosition = {
        id: posId,
        accountId: account.id,
        userId: input.userId,
        symbol: input.symbol,
        side: input.side,
        qty: input.qty,
        entryPrice: execPrice,
        stopLoss: input.stopLoss,
        takeProfit: input.takeProfit,
        riskPct,
        openedAt: nowIso,
        status: 'open',
      };
      draft.positions.unshift(createdPosition);

      draft.trades.unshift({
        id: `trd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        accountId: account.id,
        userId: input.userId,
        orderId,
        positionId: posId,
        symbol: input.symbol,
        side: input.side,
        qty: input.qty,
        price: execPrice,
        fee,
        executedAt: nowIso,
      });
    }

    appendAuditLog(draft, {
      userId: input.userId,
      action: shouldFillImmediately ? 'order_filled' : 'order_placed_pending',
      resource: 'orders',
      details: `${input.type.toUpperCase()} ${input.side.toUpperCase()} ${input.qty} ${input.symbol} @ $${execPrice}`,
    });

    const unlocked = syncProgressionMetrics(draft, input.userId);
    const snapshot = computePortfolioSnapshot(draft, input.userId);

    return {
      order,
      position: createdPosition,
      snapshot,
      unlockedAchievements: unlocked,
    };
  });
}

export async function closePositionTransactional(userId: string, positionId: string) {
  const preStateQuoteLookup = await updateState((d) => {
    const pos = d.positions.find(
      (p) => p.id === positionId && p.userId === userId && p.status === 'open'
    );
    return pos?.symbol ?? null;
  });

  const liveQuote = preStateQuoteLookup
    ? await getLatestQuoteForSymbol(preStateQuoteLookup)
    : null;

  return updateState((draft) => {
    const pos = draft.positions.find(
      (p) => p.id === positionId && p.userId === userId && p.status === 'open'
    );
    if (!pos) {
      throw new TradingValidationError('Open position not found.', 404);
    }

    const account = draft.accounts.find((a) => a.id === pos.accountId && a.userId === userId);
    if (!account) {
      throw new TradingValidationError('Account not found.', 404);
    }

    const instrument = draft.instruments.find((i) => i.symbol === pos.symbol);
    if (instrument && liveQuote) {
      instrument.price = liveQuote.price;
      instrument.prevClose = liveQuote.prevClose;
      instrument.changePct = liveQuote.changePct;
      instrument.high24h = liveQuote.high24h;
      instrument.low24h = liveQuote.low24h;
      instrument.volume = liveQuote.volume;
      instrument.feedStatus = liveQuote.feedStatus;
      instrument.providerName = liveQuote.providerName;
      instrument.feedTier = liveQuote.feedTier;
      instrument.dataTimestamp = liveQuote.dataTimestamp;
      instrument.sessionNote = liveQuote.sessionNote;
    }

    if (
      !instrument ||
      instrument.price === null ||
      !Number.isFinite(instrument.price) ||
      instrument.feedStatus === 'DATA UNAVAILABLE' ||
      instrument.feedStatus === 'DISCONNECTED'
    ) {
      throw new TradingValidationError(
        `Cannot close ${pos.symbol} while market feed is ${instrument?.feedStatus ?? 'unavailable'}.`,
        400
      );
    }

    if (instrument.feedStatus === 'MARKET CLOSED') {
      throw new TradingValidationError(
        `Cannot close ${pos.symbol} while market is closed. ${instrument.sessionNote}.`,
        400
      );
    }

    const exitPrice = instrument.price;
    const exitNotional = exitPrice * pos.qty;
    const closeFee = calculateCommission(exitNotional);
    const grossPnl =
      pos.side === 'buy'
        ? (exitPrice - pos.entryPrice) * pos.qty
        : (pos.entryPrice - exitPrice) * pos.qty;
    const netPnl = Number((grossPnl - closeFee).toFixed(2));
    const collateralReleased = Number((pos.entryPrice * pos.qty).toFixed(2));

    const nowIso = new Date().toISOString();
    pos.status = 'closed';
    pos.closedAt = nowIso;
    pos.exitPrice = exitPrice;
    pos.realizedPnl = netPnl;
    if (pos.stopLoss !== undefined) {
      const riskPerUnit = Math.abs(pos.entryPrice - pos.stopLoss);
      if (riskPerUnit > 0) {
        const move = pos.side === 'buy' ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
        pos.rMultiple = Number((move / riskPerUnit).toFixed(2));
      }
    }

    account.cashBalance = Number((account.cashBalance + collateralReleased + netPnl).toFixed(2));
    account.realizedPnl = Number((account.realizedPnl + netPnl).toFixed(2));
    account.totalFeesPaid = Number((account.totalFeesPaid + closeFee).toFixed(2));
    account.updatedAt = nowIso;

    draft.accountTransactions.unshift({
      id: `atx-${Date.now()}-c1`,
      accountId: account.id,
      userId,
      type: 'trade_credit',
      amount: collateralReleased,
      balanceAfter: Number((account.cashBalance - netPnl).toFixed(2)),
      referenceId: pos.id,
      note: `Collateral released from closing ${pos.qty} ${pos.symbol}`,
      createdAt: nowIso,
    });

    draft.accountTransactions.unshift({
      id: `atx-${Date.now()}-c2`,
      accountId: account.id,
      userId,
      type: 'realized_pnl',
      amount: netPnl,
      balanceAfter: account.cashBalance,
      referenceId: pos.id,
      note: `Net realized P&L on ${pos.symbol} (after $${closeFee.toFixed(2)} exit fee)`,
      createdAt: nowIso,
    });

    draft.trades.unshift({
      id: `trd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      accountId: account.id,
      userId,
      orderId: `close-${pos.id}`,
      positionId: pos.id,
      symbol: pos.symbol,
      side: pos.side === 'buy' ? 'sell' : 'buy',
      qty: pos.qty,
      price: exitPrice,
      fee: closeFee,
      realizedPnl: netPnl,
      executedAt: nowIso,
    });

    appendAuditLog(draft, {
      userId,
      action: 'position_closed',
      resource: 'positions',
      details: `Closed ${pos.qty} ${pos.symbol} @ $${exitPrice} (Net P&L $${netPnl.toFixed(2)})`,
    });

    const unlocked = syncProgressionMetrics(draft, userId);
    const snapshot = computePortfolioSnapshot(draft, userId);
    return {
      position: pos,
      realizedPnl: netPnl,
      snapshot,
      unlockedAchievements: unlocked,
    };
  });
}

export async function resetPaperAccountTransactional(userId: string) {
  return updateState((draft) => {
    const account = draft.accounts.find((a) => a.userId === userId);
    if (!account) {
      throw new TradingValidationError('Paper-trading account not found.', 404);
    }

    const nowIso = new Date().toISOString();
    for (const order of draft.orders) {
      if (order.userId === userId && order.status === 'pending') {
        order.status = 'cancelled';
        order.updatedAt = nowIso;
      }
    }
    for (const pos of draft.positions) {
      if (pos.userId === userId && pos.status === 'open') {
        pos.status = 'closed';
        pos.closedAt = nowIso;
        pos.exitPrice = pos.entryPrice;
        pos.realizedPnl = 0;
      }
    }

    if (account.realizedPnl < 0) {
      account.disqualifiedFromLeaderboard = true;
    }
    account.cashBalance = account.initialBalance;
    account.realizedPnl = 0;
    account.totalFeesPaid = 0;
    account.resetCount += 1;
    account.updatedAt = nowIso;

    draft.accountTransactions.unshift({
      id: `atx-${Date.now()}-rst`,
      accountId: account.id,
      userId,
      type: 'account_reset',
      amount: account.initialBalance,
      balanceAfter: account.initialBalance,
      note: `Paper account reset #${account.resetCount} to $10,000.00`,
      createdAt: nowIso,
    });

    appendAuditLog(draft, {
      userId,
      action: 'paper_account_reset',
      resource: 'accounts',
      details: `Controlled reset #${account.resetCount} back to $10,000.00`,
    });

    return computePortfolioSnapshot(draft, userId);
  });
}
