import React, { useState } from 'react';
import { api } from '../../services/api';
import { PoolChart } from '../../components/charts/PoolChart';
import {
  Users, Package, Layers, Warehouse, MapPin,
  Calendar, Info, Loader2, AlertTriangle
} from 'lucide-react';

// Smart Supply Aggregation (Feature 4C Phase 1). Browse-only visualization
// over GET /api/pools. No transactions: no procurement handoff, no orders,
// no reservations (Phase 2). Every number shown comes from the backend
// response. Pools are name-grouped planning conveniences, never presented
// as verified FPO membership.
export const SupplyPoolsPage = ({ onNavigate }) => {
  const [crops, setCrops] = useState([]);
  const [cropId, setCropId] = useState('');
  const [district, setDistrict] = useState('Eluru');
  const [data, setData] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [searched, setSearched] = useState(false);

  React.useEffect(() => {
    api.getCrops().then((r) => r.crops && setCrops(r.crops)).catch(() => {});
  }, []);

  const viewPools = async () => {
    if (!cropId) {
      setError('Please select a crop to view supply pools.');
      return;
    }
    setLoading(true);
    setError('');
    setData(null);
    setDetail(null);
    setDetailError('');
    setSearched(true);
    try {
      const params = { cropId };
      if (district.trim()) params.district = district.trim();
      const res = await api.getSupplyPools(params);
      setData(res);
    } catch (e) {
      setError(e.message || 'Failed to load supply pools');
    } finally {
      setLoading(false);
    }
  };

  const openDetail = async (pool) => {
    setDetailLoading(true);
    setDetailError('');
    setDetail(null);
    try {
      const params = { cropId: data.crop.id };
      if (data.district) params.district = data.district;
      const res = await api.getSupplyPoolDetail(pool.poolKey, params);
      setDetail(res.pool);
    } catch (e) {
      setDetailError(e.message || 'Failed to load pool detail');
    } finally {
      setDetailLoading(false);
    }
  };

  const poolTypeBadge = (pool) =>
    pool.fpoName === 'Independent Producers'
      ? 'bg-slate-200 text-slate-700 border-slate-300'
      : 'bg-emerald-100 text-emerald-800 border-emerald-200';

  const poolTypeLabel = (pool) =>
    pool.fpoName === 'Independent Producers' ? 'Independent producer pool' : 'Name-grouped supply pool';

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-100 text-emerald-800 uppercase">
            Computed Supply Aggregation • MVP
          </span>
        </div>
        <h2 className="text-2xl font-black text-slate-900 mt-1">Smart Supply Aggregation</h2>
        <p className="text-xs text-slate-500">Aggregate available farmer supply into procurement-ready pools</p>
      </div>

      {/* Filter section */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Crop</label>
            <select value={cropId} onChange={(e) => setCropId(e.target.value)} className="w-full text-xs p-2.5 border border-slate-300 rounded-xl bg-white font-medium">
              <option value="">Select a crop…</option>
              {crops.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">District (optional, strict when set)</label>
            <input value={district} onChange={(e) => setDistrict(e.target.value)} className="w-full text-xs p-2.5 border border-slate-300 rounded-xl" placeholder="Eluru" />
          </div>
        </div>
        <button
          onClick={viewPools}
          disabled={loading}
          className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs shadow-md transition flex items-center gap-2"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Warehouse className="w-4 h-4" />}
          {loading ? 'Loading available supply pools...' : 'View Supply Pools'}
        </button>
      </div>

      {loading && (
        <div className="bg-white rounded-2xl p-12 border text-center animate-pulse text-xs font-semibold text-slate-600">
          <Loader2 className="w-8 h-8 text-emerald-600 mx-auto mb-2 animate-spin" />
          Loading available supply pools...
        </div>
      )}

      {!loading && error && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-5 text-xs text-rose-800 space-y-2">
          <div>{error}</div>
          {cropId && <button onClick={viewPools} className="px-4 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-bold text-[11px]">Try Again</button>}
        </div>
      )}

      {!loading && !error && !searched && (
        <div className="bg-white rounded-2xl p-10 border text-center text-xs text-slate-500">
          <Warehouse className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          Select a crop and district to view available supply pools.
        </div>
      )}

      {!loading && !error && data && (
        <>
          {/* Summary KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">Total Available Supply</div>
              <div className="text-2xl font-black text-slate-900">{data.totalAvailableKg.toLocaleString()} <span className="text-xs font-medium">kg</span></div>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">Supply Pools</div>
              <div className="text-2xl font-black text-slate-900">{data.poolCount}</div>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">Farmers</div>
              <div className="text-2xl font-black text-slate-900">{data.totalFarmers}</div>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">Lots</div>
              <div className="text-2xl font-black text-slate-900">{data.totalLots}</div>
            </div>
          </div>

          {data.pools.length === 0 ? (
            <div className="bg-white rounded-2xl p-10 border text-center text-xs text-slate-600">
              <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto mb-2" />
              <div className="font-bold text-sm text-slate-900">No available supply pools found</div>
              <p className="mt-1">No currently available produce matches the selected crop and district.</p>
            </div>
          ) : (
            <>
              <PoolChart pools={data.pools} />

              {/* Pool cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {data.pools.map((p) => (
                  <div key={p.poolKey} className="bg-white rounded-2xl p-5 border border-slate-200 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-extrabold text-base text-slate-900">{p.fpoName}</h3>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border flex-shrink-0 ${poolTypeBadge(p)}`}>
                        {poolTypeLabel(p)}
                      </span>
                    </div>
                    <div className="text-2xl font-black text-slate-900">{p.totalAvailableKg.toLocaleString()} <span className="text-xs font-medium">kg</span></div>
                    <div className="text-[11px] text-slate-500 flex items-center gap-1">
                      <Users className="w-3.5 h-3.5" /> {p.farmerCount} Farmer{p.farmerCount === 1 ? '' : 's'} • {p.lotCount} Lot{p.lotCount === 1 ? '' : 's'}
                    </div>
                    <div className="text-xs">
                      <span className="text-slate-400 text-[11px]">Qty-weighted avg. price</span>
                      <div className="font-black text-emerald-800">{p.avgPricePerKg != null ? `₹${p.avgPricePerKg}/kg` : '—'}</div>
                      <div className="text-[10px] text-slate-400">Indicative weighted average from currently available lots.</div>
                    </div>
                    <div className="text-xs space-y-1">
                      {Object.entries(p.gradeMix || {}).map(([g, m]) => (
                        <div key={g} className="flex justify-between p-1.5 rounded-lg bg-slate-50">
                          <span className="font-semibold">{g}</span>
                          <span className="font-mono text-slate-600">{Number(m.quantityKg).toLocaleString()} kg</span>
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
                      <span className="flex items-center gap-1"><MapPin className="w-3.5 h-3.5" />{p.district}</span>
                      {p.earliestAvailableFrom && (
                        <span className="flex items-center gap-1"><Calendar className="w-3.5 h-3.5" />From {p.earliestAvailableFrom}</span>
                      )}
                      {p.spreadKm != null && <span>Supplier spread: {p.spreadKm} km (estimate)</span>}
                    </div>
                    <button
                      onClick={() => openDetail(p)}
                      className="px-4 py-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 font-bold text-xs transition"
                    >
                      View Supply
                    </button>
                  </div>
                ))}
              </div>

              {/* Pool detail */}
              {detailLoading && (
                <div className="bg-white rounded-2xl p-8 border text-center text-xs text-slate-500 animate-pulse">Loading pool detail...</div>
              )}
              {detailError && (
                <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs text-rose-800">{detailError}</div>
              )}
              {detail && (
                <div className="bg-white rounded-2xl p-5 sm:p-6 border border-emerald-200 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="font-extrabold text-base text-slate-900">{detail.fpoName}</h3>
                      <p className="text-[11px] text-slate-500">
                        {detail.totalAvailableKg.toLocaleString()} kg · {detail.farmerCount} farmer{detail.farmerCount === 1 ? '' : 's'} · {detail.lotCount} lot{detail.lotCount === 1 ? '' : 's'}
                        {detail.avgPricePerKg != null && <> · ₹{detail.avgPricePerKg}/kg weighted avg</>}
                      </p>
                    </div>
                    <button onClick={() => setDetail(null)} className="px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-500 hover:bg-slate-100">Close</button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="p-2.5 rounded-xl bg-slate-50"><span className="text-slate-400 text-[11px]">District</span><div className="font-bold">{detail.district}</div></div>
                    <div className="p-2.5 rounded-xl bg-slate-50"><span className="text-slate-400 text-[11px]">Collection centroid</span><div className="font-bold font-mono">{detail.centroidLat != null ? `${detail.centroidLat}, ${detail.centroidLng}` : '—'}</div></div>
                    <div className="p-2.5 rounded-xl bg-slate-50"><span className="text-slate-400 text-[11px]">Spread</span><div className="font-bold">{detail.spreadKm != null ? `${detail.spreadKm} km (estimate)` : '—'}</div></div>
                    <div className="p-2.5 rounded-xl bg-slate-50"><span className="text-slate-400 text-[11px]">Earliest availability</span><div className="font-bold">{detail.earliestAvailableFrom || '—'}</div></div>
                  </div>

                  <div className="space-y-2">
                    {(detail.lines || []).map((l) => (
                      <div key={l.produceId} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-slate-900">{l.farmerName}</span>
                          <span className="font-black text-emerald-800">{Number(l.availableQtyKg).toLocaleString()} kg @ {l.expectedPricePerKg != null ? `₹${l.expectedPricePerKg}/kg` : '—'}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-3 gap-y-0.5">
                          <span className="flex items-center gap-1"><Package className="w-3 h-3" />{l.produceId}</span>
                          <span>{l.qualityGrade}</span>
                          <span>{l.district}</span>
                          {l.harvestDate && <span>Harvest {l.harvestDate}</span>}
                          {l.availableFrom && <span>From {l.availableFrom}</span>}
                          {l.availableUntil && <span>Until {l.availableUntil}</span>}
                          {l.verificationStatus && <span>{l.verificationStatus}</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {/* Disclaimer */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex gap-2 text-[11px] text-slate-500">
            <Info className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>Supply pools are computed from currently available produce listings. Grouping uses the farmer-entered name field and does not verify formal FPO membership. Quantities are indicative until procurement requests are confirmed.</span>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-400">
            <Layers className="w-3.5 h-3.5" />
            <span>Grouping: {data.groupingNote}</span>
          </div>
        </>
      )}
    </div>
  );
};
