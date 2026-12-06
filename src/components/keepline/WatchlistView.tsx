import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { apiRequest } from '../../lib/apiClient';
import type { Watchlist } from '../../server/types';
import { formatDataTimestamp, formatPct, formatPrice } from '../../utils/format';
import type { LiveInstrumentRow } from './DashboardView';
import { FeedStatusBadge } from './FeedStatusBadge';

interface WatchlistViewProps {
  instruments: LiveInstrumentRow[];
  onOpenInDesk: (symbol: string) => void;
}

export const WatchlistView: React.FC<WatchlistViewProps> = ({
  instruments,
  onOpenInDesk,
}) => {
  const [watchlists, setWatchlists] = useState<Watchlist[]>([]);
  const [selectedListId, setSelectedListId] = useState<string>('');
  const [newListName, setNewListName] = useState('');
  const [symbolToAdd, setSymbolToAdd] = useState(instruments[0]?.symbol ?? 'BTC-USD');

  const load = async () => {
    const res = await apiRequest<{ watchlists: Watchlist[] }>('/api/trading/watchlists');
    setWatchlists(res.watchlists);
    if (!selectedListId && res.watchlists[0]) {
      setSelectedListId(res.watchlists[0].id);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const currentList =
    watchlists.find((w) => w.id === selectedListId) ?? watchlists[0];
  const instMap = new Map(instruments.map((i) => [i.symbol, i]));

  const handleCreateList = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newListName.trim()) return;
    const res = await apiRequest<{ watchlist: Watchlist }>('/api/trading/watchlists', {
      method: 'POST',
      body: { name: newListName.trim() },
    });
    setNewListName('');
    await load();
    setSelectedListId(res.watchlist.id);
  };

  const handleAddSymbol = async () => {
    if (!currentList) return;
    await apiRequest(`/api/trading/watchlists/${currentList.id}/items`, {
      method: 'POST',
      body: { symbol: symbolToAdd },
    });
    await load();
  };

  const handleMove = async (index: number, delta: -1 | 1) => {
    if (!currentList) return;
    const arr = currentList.items.map((i) => i.symbol);
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= arr.length) return;
    const [moved] = arr.splice(index, 1);
    arr.splice(nextIdx, 0, moved);
    await apiRequest(`/api/trading/watchlists/${currentList.id}/reorder`, {
      method: 'PATCH',
      body: { symbols: arr },
    });
    await load();
  };

  const handleRemove = async (symbol: string) => {
    if (!currentList) return;
    await apiRequest(
      `/api/trading/watchlists/${currentList.id}/items/${encodeURIComponent(symbol)}`,
      { method: 'DELETE' }
    );
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">
            Market Watchlists
          </h2>
          <p className="text-xs text-slate-400">
            Live exchange feeds where connected; explicit session and availability states on unconfigured markets.
          </p>
        </div>

        <form onSubmit={handleCreateList} className="flex items-center gap-2">
          <input
            type="text"
            value={newListName}
            onChange={(e) => setNewListName(e.target.value)}
            placeholder="New watchlist name..."
            className="border border-white/10 bg-[#080D16] px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-[#D4AF37]"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1 bg-[#D4AF37] px-3 py-1.5 text-xs font-semibold text-[#05080E] hover:bg-[#e0be4e]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Create</span>
          </button>
        </form>
      </div>

      {/* Watchlist Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {watchlists.map((wl) => (
          <div key={wl.id} className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setSelectedListId(wl.id)}
              className={`border px-3 py-1.5 text-xs font-medium ${
                currentList?.id === wl.id
                  ? 'border-[#D4AF37]/45 bg-[#D4AF37]/10 text-amber-200'
                  : 'border-white/10 bg-[#080D16] text-slate-400 hover:text-slate-200'
              }`}
            >
              {wl.name} ({wl.items.length})
            </button>
            {watchlists.length > 1 && (
              <button
                type="button"
                aria-label={`Delete ${wl.name}`}
                onClick={async () => {
                  await apiRequest(`/api/trading/watchlists/${wl.id}`, {
                    method: 'DELETE',
                  });
                  setSelectedListId('');
                  await load();
                }}
                className="p-1 text-slate-500 hover:text-red-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>

      {currentList && (
        <div className="border border-white/[0.08] bg-[#080D16]/75 p-5 backdrop-blur-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
            <h3 className="text-sm font-semibold text-slate-100">
              {currentList.name}
            </h3>
            <div className="flex items-center gap-2">
              <select
                value={symbolToAdd}
                onChange={(e) => setSymbolToAdd(e.target.value)}
                className="border border-white/10 bg-[#05080E] px-3 py-1.5 font-mono text-xs text-slate-100"
              >
                {instruments.map((inst) => (
                  <option key={inst.symbol} value={inst.symbol}>
                    {inst.symbol} — {inst.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void handleAddSymbol()}
                className="border border-white/15 bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-slate-100 hover:border-[#D4AF37]/50"
              >
                Add Instrument
              </button>
            </div>
          </div>

          {currentList.items.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">
              This watchlist is empty. Select an instrument above to add it.
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] text-slate-400">
                    <th className="py-2">Symbol</th>
                    <th className="py-2">Feed Status</th>
                    <th className="py-2">Source &amp; Timestamp</th>
                    <th className="py-2 text-right">Mark Price</th>
                    <th className="py-2 text-right">24h Change</th>
                    <th className="py-2 text-right">Volume</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {currentList.items.map((item, idx) => {
                    const inst = instMap.get(item.symbol);
                    if (!inst) return null;
                    return (
                      <tr key={item.symbol} className="hover:bg-white/[0.02]">
                        <td className="py-2.5">
                          <button
                            type="button"
                            onClick={() => onOpenInDesk(inst.symbol)}
                            className="font-mono font-semibold text-slate-100 hover:text-[#D4AF37]"
                          >
                            {inst.symbol}
                          </button>
                          <div className="text-[11px] text-slate-500">
                            {inst.name} · {inst.assetClass}
                          </div>
                        </td>
                        <td className="py-2.5">
                          <FeedStatusBadge status={inst.feedStatus} compact />
                        </td>
                        <td className="py-2.5 font-mono text-[11px] text-slate-400">
                          <div>{inst.providerName}</div>
                          <div className="text-slate-500">
                            {formatDataTimestamp(inst.dataTimestamp)}
                          </div>
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums">
                          {inst.price !== null ? `$${formatPrice(inst.price)}` : '—'}
                        </td>
                        <td
                          className={`py-2.5 text-right font-mono tabular-nums ${
                            inst.changePct === null
                              ? 'text-slate-500'
                              : inst.changePct >= 0
                                ? 'text-emerald-400'
                                : 'text-red-400'
                          }`}
                        >
                          {formatPct(inst.changePct)}
                        </td>
                        <td className="py-2.5 text-right font-mono text-slate-400 tabular-nums">
                          {inst.volume ?? '—'}
                        </td>
                        <td className="py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              aria-label="Move up"
                              onClick={() => void handleMove(idx, -1)}
                              className="p-1 text-slate-400 hover:text-white"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label="Move down"
                              onClick={() => void handleMove(idx, 1)}
                              className="p-1 text-slate-400 hover:text-white"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenInDesk(inst.symbol)}
                              className="border border-white/15 px-2 py-0.5 text-[11px] text-slate-200 hover:border-[#D4AF37]"
                            >
                              Trade
                            </button>
                            <button
                              type="button"
                              aria-label="Remove"
                              onClick={() => void handleRemove(inst.symbol)}
                              className="p-1 text-slate-500 hover:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
