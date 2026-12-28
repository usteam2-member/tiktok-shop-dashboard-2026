"use client";
import { useEffect, useMemo, useState } from "react";
import { fetchMonthSummaries, fetchProductMonthly, isOngoing, MonthSummary, ProductMonthly, REGIONS, ReportRegion } from "@/lib/report";
import { fetchGmax, aggregateGmaxRange, GmaxData } from "@/lib/gmax";
import { fetchTargets, matchProduct, TargetRow } from "@/lib/target";
import { usToday } from "@/lib/kpi";

const UP = "#15803d";
const DOWN = "#9b2c2c";

const fmtInt = (v: number) => Math.round(v).toLocaleString("ko-KR");
const fmtManwon = (v: number) => `${Math.round(v / 10000).toLocaleString("ko-KR")}만원`;

interface Metric {
  label: string;
  get: (m: MonthSummary) => number | null;
  fmt: (v: number) => string;
  hint?: string;
  sub?: boolean;    // 총 매출 아래 채널별 매출 (들여쓰기)
  liveOnly?: boolean; // 라이브 집계가 있는 지역만 표시
}

const METRICS: Metric[] = [
  { label: "총 매출 (KRW)", get: m => m.revenue, fmt: fmtManwon },
  { label: "1) 샵 라이브 커머스", get: m => m.live, fmt: fmtManwon, sub: true, liveOnly: true, hint: "GMV | Daily 'Sales by channel' 아래 '1. Shop live' 열" },
  { label: "2) 어필리에이트 및 그 외", get: m => m.affiliate, fmt: fmtManwon, sub: true, liveOnly: true, hint: "총 매출 − 샵 라이브 커머스" },
  { label: "총 주문수", get: m => m.orders, fmt: fmtInt },
  { label: "객단가 (KRW)", get: m => m.aov, fmt: v => `${fmtInt(v)}원` },
  { label: "ROAS total", get: m => m.roasTotal, fmt: v => v.toFixed(2), hint: "총 매출 ÷ 전체 광고비" },
];

// 증감: ↑ 초록 / ↓ 빨강 + 크기만큼 막대 (60% 이상이면 가득)
// 모든 행이 같은 폭(글자 칸 + 막대 칸)이라 숫자·막대·'-'가 한 줄로 맞춰짐
function Change({ pct }: { pct: number | null }) {
  const none = pct === null || !isFinite(pct);
  const up = !none && pct! >= 0;
  const color = none ? "#cbd5e1" : up ? UP : DOWN;
  const width = none ? 0 : Math.max(3, Math.min(1, Math.abs(pct!) / 60) * 120);
  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 12, width: 210 }}>
      <span style={{ width: 78, textAlign: "right", color, fontWeight: 700, fontSize: 15, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
        {none ? "-" : `${up ? "↑" : "↓"} ${Math.abs(pct!).toFixed(1)}%`}
      </span>
      <span style={{ width: 120, display: "flex" }}>
        {!none && <span style={{ width, height: 6, borderRadius: 3, background: color }} />}
      </span>
    </div>
  );
}

// 금액: 1억 이상 "8.9억", 그 아래 "8,201만원"
// 금액은 억 단위로 통일: 7천만원 → 0.7억 (0.1억 미만은 소수 둘째 자리, 예: 0.04억)
const fmtShort = (v: number) => {
  const e = v / 1e8;
  return `${e >= 0.1 || e === 0 ? e.toLocaleString("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : e.toFixed(2)}억`;
};
const fmtQty = (v: number) => `${Math.round(v).toLocaleString("ko-KR")}개`;
const C_PREV = "#8bb8e8";
const C_CUR = "#1e4d8c";

const GRID = "36px minmax(160px, 1.3fr) 76px 32px minmax(90px, 2fr) 90px 100px 100px 70px 84px";
const typeOf = (sku: string) => (sku.startsWith("BD") ? "번들" : sku.startsWith("SB") ? "단품" : "");

// 제품별 매출: 선택 월 Top 10 × 전월 비교
// PID → 그 달 ROI (Gmax 광고 시트: 월 GMV 합 ÷ 월 Ads spend 합)
function roiByPid(gmax: GmaxData | null, m?: MonthSummary): Record<string, number> {
  const out: Record<string, number> = {};
  if (!gmax || !m) return out;
  for (const r of aggregateGmaxRange(gmax, `${m.key}-01`, `${m.key}-31`)) {
    if (r.pid && r.roi !== null && !(r.pid in out)) out[r.pid] = r.roi;
  }
  return out;
}

function ProductCompare({ data, gmax, cur, prev, label }: { data: ProductMonthly | null; gmax: GmaxData | null; cur: MonthSummary; prev?: MonthSummary; label: (m: MonthSummary) => string }) {
  const roiCur = roiByPid(gmax, cur);
  const roiPrev = roiByPid(gmax, prev);
  const roiText = (v: number | undefined) => (v === undefined ? "-" : v.toFixed(2));
  // ROI 증감 = 선택 월 − 전월 (증감율이 아닌 포인트 차이). 화면에 보이는 소수 둘째 자리 값끼리 뺌
  const roiDiff = (pid: string): number | null => {
    const a = roiPrev[pid], b = roiCur[pid];
    return a === undefined || b === undefined ? null : Math.round(b * 100) / 100 - Math.round(a * 100) / 100;
  };
  if (!data) return <div style={{ padding: 30, textAlign: "center", color: "#94a3b8" }}>제품별 매출 불러오는 중...</div>;
  const curVals = data.revenue[cur.key];
  const prevVals = prev ? data.revenue[prev.key] : undefined;
  const curQty = data.orders[cur.key] || [];
  const prevQty = prev ? data.orders[prev.key] || [] : [];
  if (!curVals) return <div style={{ padding: 30, textAlign: "center", color: "#94a3b8" }}>{cur.month}월 제품별 매출이 없어요</div>;

  const top = data.products
    .map((p, i) => ({ ...p, cur: curVals[i] || 0, prev: prevVals?.[i] || 0, curQty: curQty[i] || 0, prevQty: prevQty[i] || 0 }))
    .filter(r => r.cur > 0)
    .sort((a, b) => b.cur - a.cur)
    .slice(0, 10);
  const max = Math.max(1, ...top.flatMap(r => [r.cur, r.prev]));
  const bar = (v: number, color: string) => (
    <div style={{ height: 14, width: `${Math.max(v > 0 ? 0.6 : 0, (v / max) * 100)}%`, minWidth: v > 0 ? 3 : 0, background: color, borderRadius: 3 }} />
  );

  return (
    <div style={{ marginTop: 28 }}>
      <div style={{ fontSize: 16, fontWeight: 700, color: "#1c1917", marginBottom: 12 }}>제품별 매출</div>
      <div style={{ background: "#fdfcfb", border: "1px solid #e7e5e4", borderRadius: 10, padding: "14px 20px 6px" }}>
        {/* 범례 */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 18, fontSize: 13, color: "#57534e", paddingBottom: 12, borderBottom: "1px solid #e7e5e4" }}>
          {prev && <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span style={{ width: 14, height: 14, borderRadius: 3, background: C_PREV }} />{label(prev)}</span>}
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span style={{ width: 14, height: 14, borderRadius: 3, background: C_CUR }} />{label(cur)}</span>
          <span style={{ color: UP }}>↑ <span style={{ color: "#57534e" }}>증가</span></span>
          <span style={{ color: DOWN }}>↓ <span style={{ color: "#57534e" }}>감소</span></span>
        </div>

        {/* 열 제목 */}
        <div style={{ display: "grid", gridTemplateColumns: GRID, gap: 12, padding: "12px 0 8px", borderBottom: "1px solid #e7e5e4", fontSize: 12, fontWeight: 500, color: "#a8a29e" }}>
          <div>#</div>
          <div>제품명</div>
          <div style={{ textAlign: "center" }}>구분</div>
          <div />
          <div />
          <div style={{ textAlign: "right" }}>판매수량</div>
          <div style={{ textAlign: "right" }}>매출액</div>
          <div style={{ textAlign: "right" }}>매출액 증감</div>
          <div style={{ textAlign: "right" }}>ROI</div>
          <div style={{ textAlign: "right" }} title="선택 월 ROI − 전월 ROI (포인트)">ROI 증감</div>
        </div>
        {top.map((r, i) => {
          const dRoi = roiDiff(r.pid);
          const pct = r.prev > 0 ? ((r.cur - r.prev) / r.prev) * 100 : null;
          return (
            <div key={r.pid || r.sku + i} style={{ display: "grid", gridTemplateColumns: GRID, alignItems: "center", gap: 12, padding: "14px 0", borderBottom: i < top.length - 1 ? "1px solid #e7e5e4" : "none" }}>
              <div style={{ fontSize: 16, color: "#78716c" }}>{i + 1}</div>
              <div>
                <div style={{ fontSize: 15, color: "#1c1917", lineHeight: 1.35 }}>{r.name}</div>
                <div style={{ fontSize: 12, color: "#a8a29e", marginTop: 2 }}>{r.sku}</div>
              </div>
              {/* 구분 열: SKU로 판단 (SB… = 단품, BD… = 번들) */}
              <div style={{ textAlign: "center" }}>
                {typeOf(r.sku) ? (
                  <span style={{
                    display: "inline-block", fontSize: 12, fontWeight: 600, padding: "3px 12px", borderRadius: 999,
                    background: typeOf(r.sku) === "번들" ? "#eef2ff" : "#f1f5f9", color: typeOf(r.sku) === "번들" ? "#4338ca" : "#475569",
                  }}>{typeOf(r.sku)}</span>
                ) : <span style={{ color: "#cbd5e1" }}>-</span>}
              </div>
              <div style={{ fontSize: 11, color: "#a8a29e", lineHeight: "22px", textAlign: "right" }}>
                {prev && <div>{prev.month}월</div>}
                <div>{cur.month}월</div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {prev && bar(r.prev, C_PREV)}
                {bar(r.cur, C_CUR)}
              </div>
              <div style={{ fontSize: 13, color: "#57534e", textAlign: "right", lineHeight: "22px", fontVariantNumeric: "tabular-nums" }}>
                {prev && <div>{r.prevQty > 0 ? fmtQty(r.prevQty) : "-"}</div>}
                <div style={{ color: "#1c1917", fontWeight: 600 }}>{r.curQty > 0 ? fmtQty(r.curQty) : "-"}</div>
              </div>
              <div style={{ fontSize: 13, color: "#57534e", textAlign: "right", lineHeight: "22px", fontVariantNumeric: "tabular-nums" }}>
                {prev && <div title={r.prev > 0 ? `₩${fmtInt(r.prev)}` : undefined}>{r.prev > 0 ? fmtShort(r.prev) : "-"}</div>}
                <div style={{ color: "#1c1917", fontWeight: 600 }} title={`₩${fmtInt(r.cur)}`}>{fmtShort(r.cur)}</div>
              </div>
              <div style={{ textAlign: "right", fontSize: 16, fontWeight: 700, fontVariantNumeric: "tabular-nums", color: pct === null ? "#a8a29e" : pct >= 0 ? UP : DOWN }}>
                {pct === null ? (prev ? "신규" : "-") : `${pct >= 0 ? "↑" : "↓"} ${Math.abs(pct).toFixed(1)}%`}
              </div>
              {/* ROI: 위 = 전월, 아래 = 선택 월 */}
              <div style={{ fontSize: 13, textAlign: "right", lineHeight: "22px", fontVariantNumeric: "tabular-nums" }} title="Gmax 광고 시트 기준 GMV ÷ Ads spend">
                {prev && <div style={{ color: "#78716c" }}>{roiText(roiPrev[r.pid])}</div>}
                <div style={{ color: "#1c1917", fontWeight: 700 }}>{roiText(roiCur[r.pid])}</div>
              </div>
              {/* ROI 증감: 전월 대비 포인트 차이 (예: +0.60p) */}
              <div style={{ textAlign: "right", fontSize: 15, fontWeight: 700, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", color: dRoi === null || Math.abs(dRoi) < 0.005 ? "#a8a29e" : dRoi > 0 ? UP : DOWN }}>
                {dRoi === null ? "-" : Math.abs(dRoi) < 0.005 ? "0.00p" : `${dRoi > 0 ? "+" : "-"}${Math.abs(dRoi).toFixed(2)}p`}
              </div>
            </div>
          );
        })}
      </div>
      <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 8 }}>출처: GMV | by Product 시트 (끝난 달 = 월 누적 행, 진행 중인 달 = &apos;마감 예상&apos; 행) (판매수량 = 주문수) · {cur.month}월 매출 Top 10 기준 · ROI 증감 = {cur.month}월 ROI − 전월 ROI (포인트, p)</div>
    </div>
  );
}

// 지역 하나의 데이터 상태
interface RegionData {
  region: ReportRegion;
  months: MonthSummary[] | null;
  products: ProductMonthly | null;
  gmax: GmaxData | null;          // 제품별 ROI용 (지역별 Gmax 광고 시트)
  error: string | null;
}

const prevKeyOf = (key: string) => {
  const [y, m] = key.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

// 지역 한 곳: 주요 지표 표 + 제품별 매출
function RegionSection({ d, monthKey }: { d: RegionData; monthKey: string }) {
  const title = (
    <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 18, fontWeight: 800, color: "#0f172a", margin: "8px 0 12px" }}>
      <span>{d.region.flag}</span>{d.region.label}
    </div>
  );
  if (d.error) return <div style={{ marginBottom: 36 }}>{title}<div style={{ padding: 16, background: "#fee2e2", color: "#991b1b", borderRadius: 8, fontSize: 13 }}>⚠️ {d.error}</div></div>;
  if (!d.months) return <div style={{ marginBottom: 36 }}>{title}<div style={{ padding: 30, textAlign: "center", color: "#94a3b8" }}>불러오는 중...</div></div>;

  const cur = d.months.find(m => m.key === monthKey);
  const prev = d.months.find(m => m.key === prevKeyOf(monthKey));
  if (!cur) return <div style={{ marginBottom: 36 }}>{title}<div style={{ padding: 30, textAlign: "center", color: "#94a3b8" }}>이 달의 데이터가 없어요</div></div>;

  const colLabel = (m: MonthSummary) => `${m.month}월 ${isOngoing(m) ? "마감예상" : "마감"}`;
  const th: React.CSSProperties = { padding: "14px 12px", fontSize: 13, fontWeight: 500, color: "#78716c", borderBottom: "1px solid #e7e5e4" };
  const td: React.CSSProperties = { padding: "18px 12px", fontSize: 15, borderBottom: "1px solid #e7e5e4", fontVariantNumeric: "tabular-nums" };
  const showShare = !!d.region.liveFrom; // 채널별 매출이 있는 지역만 '채널 비중' 열 표시
  const subTd: React.CSSProperties = { paddingTop: 10, paddingBottom: 10, fontSize: 14, background: "#faf9f7" };

  return (
    <div style={{ marginBottom: 44 }}>
      {title}
      <div style={{ background: "#fdfcfb", border: "1px solid #e7e5e4", borderRadius: 10, padding: "4px 20px 8px", overflowX: "auto" }}>
        <table style={{ width: "100%", minWidth: 640, borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th style={{ ...th, textAlign: "left" }}>지표</th>
              <th style={{ ...th, textAlign: "right" }}>{prev ? colLabel(prev) : "전월"}</th>
              <th style={{ ...th, textAlign: "right" }}>{colLabel(cur)}</th>
              {showShare && <th style={{ ...th, textAlign: "right" }} title="채널별 매출 ÷ 총 매출">채널 비중</th>}
              <th style={{ ...th, textAlign: "center" }}>증감({prev ? prev.month : "-"}→{cur.month}월)</th>
            </tr>
          </thead>
          <tbody>
            {METRICS.filter(mt => !mt.liveOnly || d.region.liveFrom).map(mt => {
              const a = prev ? mt.get(prev) : null;
              const b = mt.get(cur);
              // 채널 비중: 총 매출 = 100%, 채널별 매출 = 그 채널 ÷ 총 매출, 나머지 지표는 빈 칸
              const share = mt.sub ? (b !== null && cur.revenue > 0 ? `${((b / cur.revenue) * 100).toFixed(1)}%` : "-")
                : mt.label.startsWith("총 매출") && cur.live !== null ? "100%" : "";
              const pct = a !== null && b !== null && a !== 0 ? ((b - a) / a) * 100 : null;
              return (
                <tr key={mt.label}>
                  <td style={{ ...td, ...(mt.sub ? subTd : {}), fontWeight: mt.sub ? 500 : 700, color: mt.sub ? "#57534e" : "#1c1917", paddingLeft: mt.sub ? 32 : 12 }} title={mt.hint}>{mt.label}</td>
                  <td style={{ ...td, ...(mt.sub ? subTd : {}), textAlign: "right", color: "#57534e" }}>{a === null ? "-" : mt.fmt(a)}</td>
                  <td style={{ ...td, ...(mt.sub ? subTd : {}), textAlign: "right", fontWeight: mt.sub ? 600 : 700, color: "#1c1917" }}>{b === null ? "-" : mt.fmt(b)}</td>
                  {showShare && <td style={{ ...td, ...(mt.sub ? subTd : {}), textAlign: "right", color: mt.sub ? "#2563eb" : "#78716c", fontWeight: mt.sub ? 700 : 500 }}>{share}</td>}
                  <td style={{ ...td, ...(mt.sub ? subTd : {}), textAlign: "center" }}><Change pct={pct} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 8 }}>
        출처: {d.region.label} 시트 GMV | Daily (끝난 달 = 월 누적 행, 진행 중인 달 = &apos;마감 예상&apos; 행) · ROAS total = 총 매출 ÷ {d.region.liveFrom ? "Total ads spend (라이브 광고비 포함)" : "(GMV ads + Creative Boost)"}{d.region.liveFrom && " · 샵 라이브 커머스 = Sales by channel '1. Shop live' 열 (26년 11월부터) · 어필리에이트 및 그 외 = 총 매출 − 샵 라이브 커머스 · 채널 비중 = 채널별 매출 ÷ 총 매출"}{cur.aovManual && ` · ${cur.month}월 객단가 마감예상 = 직접 입력한 값`}
      </div>

      <ProductCompare data={d.products} gmax={d.gmax} cur={cur} prev={prev} label={colLabel} />
    </div>
  );
}

function MonthlyMeeting({ regions }: { regions: RegionData[] }) {
  // 선택할 수 있는 달 = 어느 지역이든 데이터가 있는 달
  const monthKeys = Array.from(new Set(regions.flatMap(r => (r.months || []).map(m => m.key)))).sort();
  const [key, setKey] = useState("");
  // 기본 기준 월: 가장 최근 달. 단, 이번 달이 시작한 지 7일 이내면(데이터가 며칠뿐이라 마감 예상이 부정확) 지난달(마감)
  const defaultKey = (() => {
    const last = monthKeys[monthKeys.length - 1] || "";
    if (!last) return "";
    const [ly, lm] = last.split("-").map(Number);
    const t = usToday();
    if (isOngoing({ year: ly, month: lm }) && t.day <= 7 && monthKeys.length > 1) return monthKeys[monthKeys.length - 2];
    return last;
  })();
  const selected = key || defaultKey;
  const [y, m] = selected ? selected.split("-").map(Number) : [0, 0];
  const [, pm] = selected ? prevKeyOf(selected).split("-").map(Number) : [0, 0];

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 20 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: "#475569" }}>기준 월</span>
        <select value={selected} onChange={e => setKey(e.target.value)} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #d1d5db", fontSize: 13 }}>
          {[...monthKeys].reverse().map(k => {
            const [yy, mm] = k.split("-").map(Number);
            return <option key={k} value={k}>{yy}년 {mm}월</option>;
          })}
        </select>
        {selected && <span style={{ fontSize: 12, color: "#94a3b8" }}>{y}년 {m}월 · {pm}월과 비교</span>}
      </div>
      {regions.map(d => <RegionSection key={d.region.key} d={d} monthKey={selected} />)}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// 월 목표: 목표 월 매출 Top 10 × 전월 마감(예상) 매출 비교 (지역별: 미국 · 영국)
//  목표 = 매출 목표 시트, 전월 = GMV | by Product 시트의 '마감 예상' 행
// ─────────────────────────────────────────────────────────────
function TargetCompare({ region, products }: { region: ReportRegion; products: ProductMonthly | null }) {
  // 연도별 목표 시트 (26년 · 27년 파일이 따로 있음). 한 시트를 못 불러와도 다른 연도는 볼 수 있게 각각 처리
  const [sources, setSources] = useState<{ year: number; rows: TargetRow[]; months: number[]; err: string | null }[] | null>(null);
  const [selKey, setSelKey] = useState("");
  useEffect(() => {
    Promise.all(region.targets.map(s =>
      fetchTargets(s.sheetId, s.gid, s.opts)
        .then(t => ({ year: s.year, ...t, err: null }))
        .catch(e => ({ year: s.year, rows: [] as TargetRow[], months: [] as number[], err: e.message as string })),
    )).then(setSources);
  }, [region]);

  const title = (
    <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 18, fontWeight: 800, color: "#0f172a", margin: "8px 0 12px" }}>
      <span>{region.flag}</span>{region.label}
    </div>
  );
  const wrap = (body: React.ReactNode) => <div style={{ marginBottom: 44 }}>{title}{body}</div>;
  if (!sources || !products) return wrap(<div style={{ padding: 40, textAlign: "center", color: "#94a3b8" }}>불러오는 중...</div>);

  const today = usToday();
  const keyOf = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;
  // 기본 = 다음 달. 그 해 시트를 못 불러오면 이유를 보여 주고, 목표가 없으면 목표가 있는 마지막 달
  const nextKey = today.month === 12 ? keyOf(today.year + 1, 1) : keyOf(today.year, today.month + 1);
  const failed = (key: string) => sources.find(s => s.err && key.startsWith(`${s.year}-`));
  const available = sources.flatMap(s => s.months.filter(m => s.rows.some(r => (r.byMonth[m] || 0) > 0)).map(m => keyOf(s.year, m)));
  if (failed(nextKey)) available.push(nextKey);
  available.sort();
  if (!available.length) return wrap(<div style={{ padding: 16, background: "#fee2e2", color: "#991b1b", borderRadius: 8 }}>⚠️ {sources.find(s => s.err)?.err || "매출 목표가 없어요"}</div>);
  const tKey = selKey || (available.includes(nextKey) ? nextKey : available[available.length - 1]);
  const [year, tm] = tKey.split("-").map(Number);
  const targets = sources.find(s => s.year === year)!;
  const prevKey = prevKeyOf(tKey);
  const [prevYear, pm] = prevKey.split("-").map(Number);
  const hasPrev = !!products.revenue[prevKey]; // 아직 실적이 없는 달이면 비교 값은 '-'
  const prevVals = products.revenue[prevKey] || [];
  const prevQtyVals = products.orders[prevKey] || [];
  const prevOngoing = isOngoing({ year: prevYear, month: pm });
  const picker = (
    <select value={tKey} onChange={e => setSelKey(e.target.value)} style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #d1d5db", fontSize: 13 }}>
      {available.map(k => <option key={k} value={k}>{`${k.slice(0, 4)}년 ${Number(k.slice(5))}월`}</option>)}
    </select>
  );
  const fail = failed(tKey);
  if (fail) return wrap(
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 20 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: "#475569" }}>목표 월</span>{picker}
      </div>
      <div style={{ padding: 16, background: "#fee2e2", color: "#991b1b", borderRadius: 8, fontSize: 13 }}>⚠️ {fail.year}년 {fail.err}</div>
    </div>,
  );

  const top = targets.rows
    .filter(r => (r.byMonth[tm] || 0) > 0)
    .sort((a, b) => b.byMonth[tm] - a.byMonth[tm])
    .slice(0, 10)
    .map(r => {
      const m = matchProduct(r, products.products);
      const prev = hasPrev && m.indices.length ? m.indices.reduce((a, i) => a + (prevVals[i] || 0), 0) : null;
      const prevQty = hasPrev && m.indices.length ? m.indices.reduce((a, i) => a + (prevQtyVals[i] || 0), 0) : null;
      const sku = r.sku || (m.indices.length ? products.products[m.indices[0]].sku : "");
      return { ...r, sku, target: r.byMonth[tm], prev, targetQty: r.qtyByMonth[tm] || 0, prevQty, via: m.via };
    });
  const max = Math.max(1, ...top.flatMap(r => [r.target, r.prev || 0]));
  const sumT = top.reduce((a, r) => a + r.target, 0);
  const sumP = top.reduce((a, r) => a + (r.prev || 0), 0);
  const sumTQ = top.reduce((a, r) => a + r.targetQty, 0);
  const sumPQ = top.reduce((a, r) => a + (r.prevQty || 0), 0);

  // 주요지표 > 제품별 매출과 같은 모양: 한 칸 안에 위 = 전월, 아래 = 목표 막대
  const bar = (v: number | null, color: string) => (
    <div style={{ height: 14, width: `${v && v > 0 ? Math.max(0.6, (v / max) * 100) : 0}%`, minWidth: v && v > 0 ? 3 : 0, background: color, borderRadius: 3 }} />
  );
  const GRID_T = "36px minmax(180px, 1.3fr) 76px 32px minmax(160px, 2fr) 90px 100px 110px";
  const prevLabel = `${pm}월 ${prevOngoing ? "마감예상" : "마감"}`;

  return wrap(
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 20 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: "#475569" }}>목표 월</span>
        {picker}
        <span style={{ fontSize: 12, color: "#94a3b8" }}>{tm}월 목표 매출 Top 10 × {prevLabel} 매출</span>
      </div>

      <div style={{ background: "#fdfcfb", border: "1px solid #e7e5e4", borderRadius: 10, padding: "14px 20px 6px", overflowX: "auto" }}>
        <div style={{ minWidth: 860 }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 18, fontSize: 13, color: "#57534e", paddingBottom: 12, borderBottom: "1px solid #e7e5e4" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span style={{ width: 14, height: 14, borderRadius: 3, background: C_PREV }} />{prevLabel}</span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span style={{ width: 14, height: 14, borderRadius: 3, background: C_CUR }} />{tm}월 목표</span>
            <span style={{ color: UP }}>↑ <span style={{ color: "#57534e" }}>증가</span></span>
            <span style={{ color: DOWN }}>↓ <span style={{ color: "#57534e" }}>감소</span></span>
          </div>
          {/* 열 제목 */}
          <div style={{ display: "grid", gridTemplateColumns: GRID_T, gap: 12, padding: "12px 0 8px", borderBottom: "1px solid #e7e5e4", fontSize: 12, fontWeight: 500, color: "#a8a29e" }}>
            <div>#</div><div>제품명</div><div style={{ textAlign: "center" }}>구분</div>
            <div /><div />
            <div style={{ textAlign: "right" }}>판매수량</div>
            <div style={{ textAlign: "right" }}>매출액</div>
            <div style={{ textAlign: "right" }}>매출액 증감</div>
          </div>
          {top.map((r, i) => {
            const pct = r.prev && r.prev > 0 ? ((r.target - r.prev) / r.prev) * 100 : null;
            const type = typeOf(r.sku);
            return (
              <div key={r.name + i} style={{ display: "grid", gridTemplateColumns: GRID_T, gap: 12, alignItems: "center", padding: "14px 0", borderBottom: "1px solid #e7e5e4" }}>
                <div style={{ fontSize: 16, color: "#78716c" }}>{i + 1}</div>
                <div>
                  <div style={{ fontSize: 15, color: "#1c1917", lineHeight: 1.35 }}>{r.name}</div>
                  <div style={{ fontSize: 12, color: "#a8a29e", marginTop: 2 }}>
                    {r.sku}
                    {r.via === "alias" && <span title="목표 시트에 참고 코드가 없어 이름으로 연결했어요" style={{ marginLeft: 6, color: "#b45309" }}>· 이름 연결</span>}
                  </div>
                </div>
                <div style={{ textAlign: "center" }}>
                  {type ? (
                    <span style={{ display: "inline-block", fontSize: 12, fontWeight: 600, padding: "3px 12px", borderRadius: 999, background: type === "번들" ? "#eef2ff" : "#f1f5f9", color: type === "번들" ? "#4338ca" : "#475569" }}>{type}</span>
                  ) : <span style={{ color: "#cbd5e1" }}>-</span>}
                </div>
                <div style={{ fontSize: 11, color: "#a8a29e", lineHeight: "22px", textAlign: "right" }}>
                  <div>{pm}월</div>
                  <div>{tm}월</div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {bar(r.prev, C_PREV)}
                  {bar(r.target, C_CUR)}
                </div>
                <div style={{ fontSize: 13, color: "#57534e", textAlign: "right", lineHeight: "22px", fontVariantNumeric: "tabular-nums" }}>
                  <div>{r.prevQty ? fmtQty(r.prevQty) : "-"}</div>
                  <div style={{ color: "#1c1917", fontWeight: 600 }}>{r.targetQty > 0 ? fmtQty(r.targetQty) : "-"}</div>
                </div>
                <div style={{ fontSize: 13, color: "#57534e", textAlign: "right", lineHeight: "22px", fontVariantNumeric: "tabular-nums" }}>
                  <div>{r.prev === null ? "-" : r.prev > 0 ? fmtShort(r.prev) : "0"}</div>
                  <div style={{ color: "#1c1917", fontWeight: 600 }}>{fmtShort(r.target)}</div>
                </div>
                <div style={{ textAlign: "right", fontSize: 16, fontWeight: 700, fontVariantNumeric: "tabular-nums", color: pct === null ? "#a8a29e" : pct >= 0 ? UP : DOWN }}>
                  {pct === null ? (r.prev === null ? `${pm}월 없음` : "신규") : `${pct >= 0 ? "↑" : "↓"} ${Math.abs(pct).toFixed(1)}%`}
                </div>
              </div>
            );
          })}
          {/* 합계 */}
          <div style={{ display: "grid", gridTemplateColumns: GRID_T, gap: 12, alignItems: "center", padding: "14px 0", borderTop: "2px solid #d6d3d1", fontWeight: 700 }}>
            <div /><div style={{ fontSize: 14 }}>Top 10 합계</div><div />
            <div style={{ fontSize: 11, fontWeight: 400, color: "#a8a29e", lineHeight: "22px", textAlign: "right" }}><div>{pm}월</div><div>{tm}월</div></div>
            <div />
            <div style={{ fontSize: 13, textAlign: "right", lineHeight: "22px", fontVariantNumeric: "tabular-nums" }}>
              <div style={{ color: "#57534e", fontWeight: 500 }}>{sumPQ > 0 ? fmtQty(sumPQ) : "-"}</div>
              <div>{sumTQ > 0 ? fmtQty(sumTQ) : "-"}</div>
            </div>
            <div style={{ fontSize: 14, textAlign: "right", lineHeight: "22px", fontVariantNumeric: "tabular-nums" }}>
              <div style={{ color: "#57534e", fontWeight: 500 }}>{fmtShort(sumP)}</div>
              <div>{fmtShort(sumT)}</div>
            </div>
            <div style={{ textAlign: "right", fontSize: 16, fontVariantNumeric: "tabular-nums", color: sumP > 0 ? (sumT >= sumP ? UP : DOWN) : "#a8a29e" }}>
              {sumP > 0 ? `${sumT >= sumP ? "↑" : "↓"} ${Math.abs(((sumT - sumP) / sumP) * 100).toFixed(1)}%` : "-"}
            </div>
          </div>
        </div>
      </div>
      <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 8 }}>
        출처: 목표 = {year}년 매출 목표 시트 &apos;{tm}월 매출&apos;·&apos;{tm}월 판매량&apos; 열 · {pm}월 = GMV | by Product 시트 (끝난 달 = 월 누적 행, 진행 중인 달 = &apos;마감 예상&apos; 행) · 참고 코드(SKU)로 연결하고, 코드가 없는 품목은 이름으로 연결(&apos;이름 연결&apos; 표시)
      </div>
    </div>
  );
}

const SUB_TABS = ["주요지표", "월 목표"] as const;

export default function Report() {
  const [tab, setTab] = useState<(typeof SUB_TABS)[number]>("주요지표");
  const [regions, setRegions] = useState<RegionData[]>(
    REGIONS.map(region => ({ region, months: null, products: null, gmax: null, error: null })),
  );

  useEffect(() => {
    const update = (key: string, patch: Partial<RegionData>) =>
      setRegions(rs => rs.map(r => (r.region.key === key ? { ...r, ...patch } : r)));
    for (const region of REGIONS) {
      fetchMonthSummaries(region).then(months => update(region.key, { months })).catch(e => update(region.key, { error: e.message }));
      fetchProductMonthly(region).then(products => update(region.key, { products })).catch(e => update(region.key, { error: e.message }));
      // 제품별 ROI = 지역별 Gmax 광고 시트
      fetchGmax(region).then(gmax => update(region.key, { gmax })).catch(() => {});
    }
  }, []);

  const body = useMemo(() => {
    if (tab === "주요지표") return <MonthlyMeeting regions={regions} />;
    if (tab === "월 목표") return <>{regions.map(d => <TargetCompare key={d.region.key} region={d.region} products={d.products} />)}</>;
    return null;
  }, [regions, tab]);

  return (
    <div>
      {/* 보고 탭 안의 하위 탭 */}
      <div style={{ display: "flex", gap: 4, borderBottom: "1px solid var(--border)", marginBottom: 20 }}>
        {SUB_TABS.map(t => (
          <button
            key={t}
            onClick={() => setTab(t)}
            style={{
              padding: "10px 16px", border: "none", background: "transparent", cursor: "pointer", fontSize: 14,
              fontWeight: tab === t ? 700 : 500, color: tab === t ? "#0f172a" : "#94a3b8",
              borderBottom: tab === t ? "2px solid #0f172a" : "2px solid transparent", marginBottom: -1,
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {body}
    </div>
  );
}
