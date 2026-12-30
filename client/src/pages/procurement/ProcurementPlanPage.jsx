import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { ProcurementPlanChart } from '../../components/charts/ProcurementPlanChart';
import { ClipboardList, Loader2, Send, CheckCircle2, AlertTriangle, Info } from 'lucide-react';

// Smart Procurement Plan (Feature #2B). Read-only recommendation + reuse of the
// existing per-supplier purchase-request flow. Never creates orders directly.
export const ProcurementPlanPage = ({ cropId = 'crop_tomato', district = 'Eluru', requiredQtyKg = 0, cropName = '', onNavigate }) => {
  const { role } = useAuth();
  const [plan, setPlan] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState({});
  const [reqState, setReqState] = useState({}); // produceId -> idle|sending|sent|error:<msg>

  const required = parseFloat(requiredQtyKg) || 0;

  useEffect(() => {
    const fetchPlan = async () => {
      setLoading(true);
      setError('');
      setPlan(null);
      try {
        const res = await api.getProcurementPlan({ cropId, district, requiredQtyKg: required });
        setPlan(res);
        // Default: all recommended lines selected.
        const all = {};
        (res.lines || []).forEach((l) => { all[l.produceId] = true; });
        setSelected(all);
      } catch (e) {
        setError(e.message || 'Procurement plan failed');
      } finally {
        setLoading(false);
      }
    };
    if (cropId && district && required > 0) fetchPlan();
    else {
      setLoading(false);
      setError('cropId, district and a requiredQtyKg greater than zero are needed to build a plan.');
    }
  }, [cropId, district, required]);

  const selectedLines = useMemo(
    () => (plan?.lines || []).filter((l) => selected[l.produceId]),
    [plan, selected]
  );
  // Greedy backend lines never sum above required; cap defensively so the UI
  // can never silently show selected allocation exceeding required quantity.
  const selectedRaw = selectedLines.reduce((s, l) => s + (Number(l.allocatedQtyKg) || 0), 0);
  const selectedKg = Math.min(selectedRaw, plan?.requiredQtyKg || selectedRaw);

  const toggle = (produceId) => setSelected((s) => ({ ...s, [produceId]: !s[produceId] }));

  const sendRequest = async (line) => {
    setReqState((s) => ({ ...s, [line.produceId]: 'sending' }));
    try {
      await api.createRequest({
        produce_id: line.produceId,
        requested_qty_kg: line.allocatedQtyKg,
        offered_price_per_kg: line.expectedPricePerKg,
        note: `Procurement plan allocation: ${line.allocatedQtyKg.toLocaleString()} kg of ${plan?.crop?.name || cropName || 'produce'} (${district}). Recommended match ${line.matchScore}%.`
      });
      setReqState((s) => ({ ...s, [line.produceId]: 'sent' }));
    } catch (e) {
      setReqState((s) => ({ ...s, [line.produceId]: `error:${e.message || 'Request failed'}` }));
    }
  };

  const statusBadge =
    plan?.status === 'FULFILLED'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
      : plan?.status === 'PARTIALLY_FULFILLED'
        ? 'bg-amber-100 text-amber-800 border-amber-200'
        : 'bg-slate-200 text-slate-700 border-slate-300';

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-100 text-emerald-800 uppercase">
            Smart Procurement Plan
          </span>
          <span className="text-xs text-slate-500 font-mono">Rule-based · read-only recommendation</span>
        </div>
        <h2 className="text-2xl font-black text-slate-900 mt-1">Smart Procurement Plan</h2>
        <p className="text-xs text-slate-500">
          {plan?.crop?.name || cropName || 'Crop'} · {district} · Need {Number(required).toLocaleString()} kg
        </p>
      </div>

      {loading ? (
        <div className="bg-white rounded-2xl p-12 border text-center animate-pulse text-xs font-semibold text-slate-600">
          <Loader2 className="w-8 h-8 text-emerald-600 mx-auto mb-2 animate-spin" />
          Ranking eligible suppliers by 5-factor match score and building allocations...
        </div>
      ) : error ? (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-5 text-xs text-rose-800">{error}</div>
      ) : plan ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">Need to Procure</div>
              <div className="text-2xl font-black text-slate-900">{plan.requiredQtyKg.toLocaleString()} <span className="text-xs font-medium">kg</span></div>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">Supply Allocated</div>
              <div className="text-2xl font-black text-slate-900">{plan.allocatedKg.toLocaleString()} <span className="text-xs font-medium">kg</span></div>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">Coverage</div>
              <div className="text-2xl font-black text-emerald-700">{plan.coveragePct}%</div>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">Shortfall</div>
              <div className={`text-2xl font-black ${plan.shortfallKg > 0 ? 'text-rose-700' : 'text-slate-900'}`}>{plan.shortfallKg.toLocaleString()} <span className="text-xs font-medium">kg</span></div>
            </div>
          </div>

          <div>
            <span className={`inline-block px-3 py-1 rounded-full text-sm font-black border ${statusBadge}`}>{plan.status}</span>
            <span className="ml-2 text-xs text-slate-500">Selected allocation: <strong className="text-slate-800">{selectedKg.toLocaleString()} kg</strong> of {plan.requiredQtyKg.toLocaleString()} kg required</span>
            {plan.lines.length > 0 && (
              <button
                onClick={() => onNavigate && onNavigate('smart-logistics', {
                  cropId, district, requiredQtyKg: plan.requiredQtyKg, cropName: plan.crop?.name || cropName,
                  produceIds: selectedLines.map((l) => l.produceId).join(',')
                })}
                className="ml-2 px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-[11px] shadow-sm transition"
              >
                Optimize Collection Route →
              </button>
            )}
          </div>

          <ProcurementPlanChart plan={plan} />

          {plan.lines.length === 0 ? (
            <div className="bg-white rounded-2xl p-10 border text-center text-xs text-slate-600">
              <ClipboardList className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              No eligible suppliers found in {district} for this crop.
            </div>
          ) : (
            <div className="space-y-3">
              {plan.lines.map((l) => {
                const st = reqState[l.produceId] || 'idle';
                return (
                  <div key={l.produceId} className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 flex flex-wrap items-start gap-4">
                    <input
                      type="checkbox"
                      checked={!!selected[l.produceId]}
                      onChange={() => toggle(l.produceId)}
                      className="mt-1 w-4 h-4 accent-emerald-600"
                      aria-label={`Select ${l.farmerName}`}
                    />
                    <div className="flex-1 min-w-[220px]">
                      <div className="font-bold text-sm text-slate-900">{l.farmerName}</div>
                      <div className="text-[11px] text-slate-500">{l.fpoName || 'Independent Producer'}</div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2 text-xs">
                        <div><span className="text-slate-400 text-[11px]">Available</span><div className="font-bold">{Number(l.availableQtyKg).toLocaleString()} kg</div></div>
                        <div><span className="text-slate-400 text-[11px]">Allocate</span><div className="font-black text-emerald-800">{Number(l.allocatedQtyKg).toLocaleString()} kg</div></div>
                        <div><span className="text-slate-400 text-[11px]">Price</span><div className="font-bold">₹{l.expectedPricePerKg}/kg</div></div>
                        <div><span className="text-slate-400 text-[11px]">Grade · Distance</span><div className="font-bold">{l.qualityGrade} · {l.distanceKm} km</div></div>
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="inline-block px-2.5 py-1 rounded-full text-xs font-black bg-emerald-100 text-emerald-900 border border-emerald-200">{l.matchScore}% match</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {plan.fpoRollup?.length > 0 && (
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <h4 className="font-bold text-xs text-slate-900 mb-2">FPO / Aggregator Rollup</h4>
              <div className="space-y-1.5 text-xs">
                {plan.fpoRollup.map((r) => (
                  <div key={r.fpoName} className="flex items-center justify-between p-2 rounded-xl bg-slate-50">
                    <span className="font-semibold">{r.fpoName}</span>
                    <span className="font-mono text-slate-600">{r.allocatedKg.toLocaleString()} kg · {r.lots} lot(s)</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {selectedLines.length > 0 && (
            <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-3">
              <h4 className="font-bold text-xs text-slate-900 flex items-center gap-2">
                <Send className="w-4 h-4 text-emerald-600" />
                Actions for selected suppliers ({selectedLines.length})
              </h4>
              {role !== 'buyer' && (
                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5 flex gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                  Purchase requests require a signed-in buyer account. Selections and the plan remain visible for all roles.
                </p>
              )}
              <div className="space-y-2">
                {selectedLines.map((l) => {
                  const st = reqState[l.produceId] || 'idle';
                  return (
                    <div key={l.produceId} className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 text-xs">
                      <span className="font-semibold">{l.farmerName} · {Number(l.allocatedQtyKg).toLocaleString()} kg @ ₹{l.expectedPricePerKg}/kg</span>
                      {st === 'sent' ? (
                        <span className="flex items-center gap-1 font-bold text-emerald-700"><CheckCircle2 className="w-4 h-4" /> Request sent</span>
                      ) : (
                        <button
                          onClick={() => sendRequest(l)}
                          disabled={st === 'sending'}
                          className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-[11px] flex items-center gap-1.5"
                        >
                          {st === 'sending' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                          {st === 'sending' ? 'Sending...' : 'Send purchase request'}
                        </button>
                      )}
                      {typeof st === 'string' && st.startsWith('error:') && (
                        <span className="w-full text-[11px] text-rose-700">{st.slice(6)}</span>
                      )}
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-400 flex gap-1.5">
                <Info className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                One request per supplier via the existing request flow. No orders are created from this page.
              </p>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
};
