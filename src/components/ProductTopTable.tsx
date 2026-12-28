"use client";
import { useEffect, useMemo, useState } from "react";
import { fetchGmax, aggregateGmaxRange, lastCompleteDate, GmaxData } from "@/lib/gmax";
import { getProductType } from "@/lib/data";
import { fetchProductRows, productOrdersInRange, aovOf, OrderStat } from "@/lib/productOrders";
import RankTable, { won } from "./RankTable";
import { useRegion } from "@/lib/region";

interface Props {
  startDate: string;  // "YYYY-MM-DD"
  endDate: string;
  shopTotal?: number; // 같은 기간 샵 전체 매출 (비교용)
  fxRate?: number;    // 같은 기간 환율 (GMV | Daily 총 매출 KRW ÷ 현지 통화) — 객단가 현지 통화 환산용
}

// 매출액 Top 20 — 순위 기준은 지역 설정(region.topBasis)
//  gmax: Gmax 광고 시트의 제품별 GMV / product: GMV | by Product 매출액 (ROI는 두 경우 모두 Gmax 광고 시트)
export default function ProductTopTable({ startDate, endDate, shopTotal, fxRate }: Props) {
  const region = useRegion();
  const byProduct = region.topBasis === "product";
  const [data, setData] = useState<GmaxData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [prodRows, setProdRows] = useState<string[][] | null>(null);

  useEffect(() => {
    setData(null); setError(null); setProdRows(null);
    fetchGmax(region).then(setData).catch(e => setError(e.message));
    fetchProductRows(region).then(setProdRows).catch(e => { setProdRows([]); if (region.topBasis === "product") setError(e.message); }); // 실패해도 표는 표시 (판매량·객단가만 "-")
  }, [region]);

  // 객단가 = GMV | by Product 시트의 같은 기간 매출액(KRW) ÷ 주문수 → 환율로 현지 통화 환산
  const orders = useMemo(
    () => (prodRows ? productOrdersInRange(prodRows, startDate, endDate) : null),
    [prodRows, startDate, endDate]
  );
  const statOf = (pid: string, sku: string) =>
    orders ? (pid && orders.byPid[pid]) || (sku ? orders.bySku[sku] : undefined) || undefined : undefined;
  // 판매량 = 같은 시트의 주문수 (보고 탭의 '판매수량'과 같은 기준)
  const aovLocal = (stat: OrderStat | undefined): string | undefined => {
    if (!fxRate || fxRate <= 0) return undefined;
    const krw = aovOf(stat);
    return krw === null ? undefined : region.symbol + (krw / fxRate).toFixed(2);
  };

  const top = useMemo(() => {
    if (!data) return [];
    const ads = aggregateGmaxRange(data, startDate, endDate);
    if (byProduct) {
      return (orders?.list || [])
        .filter(p => p.rev > 0)
        .sort((a, b) => b.rev - a.rev)
        .slice(0, 20)
        .map(p => {
          const g = p.pid ? ads.find(r => r.pid === p.pid) : undefined; // 광고 시트에 열이 없으면 ROI "-"
          return {
            pid: p.pid, sku: p.sku, baseName: p.name, type: getProductType(p.sku).replace(/[()]/g, ""),
            gmv: p.rev, ads: g ? g.ads : null, roi: g ? g.roi : null, stat: { rev: p.rev, ord: p.ord },
          };
        });
    }
    return ads
      .filter(r => r.gmv > 0)
      .sort((a, b) => b.gmv - a.gmv)
      .slice(0, 20)
      .map(r => ({ pid: r.pid, sku: r.sku, baseName: r.baseName, type: r.type, gmv: r.gmv, ads: r.ads as number | null, roi: r.roi, stat: statOf(r.pid, r.sku) }));
  }, [data, startDate, endDate, byProduct, orders]);

  const lastDate = useMemo(() => (data ? lastCompleteDate(data) : ""), [data]);
  const sumTop = (n: number) => top.slice(0, n).reduce((a, r) => a + r.gmv, 0);
  const shareOf = (v: number) => (shopTotal && shopTotal > 0 ? (v / shopTotal) * 100 : null);

  if (error) return <div style={{ padding: 16, color: "#991b1b", background: "#fee2e2", borderRadius: 6 }}>⚠️ {error}</div>;
  if (!data || (byProduct && !prodRows)) return <div style={{ padding: 40, textAlign: "center", color: "#94a3b8" }}>매출 Top 20 불러오는 중...</div>;

  return (
    <RankTable
      title="매출액 Top 20 제품"
      subtitle={`${startDate} ~ ${endDate} · ${byProduct ? "GMV | by Product 매출액" : "Gmax 광고 시트 GMV"} 기준`}
      valueLabel="매출액"
      showCategory
      qtyLabel="판매량"
      shareLabel="매출액 비중"
      shareHint="매출액 ÷ 같은 기간 샵 전체 매출"
      extraLabel="객단가"
      rows={top.map(r => ({ name: r.baseName, code: r.sku || undefined, category: r.type, roi: r.roi, qty: r.stat?.ord || undefined, share: shareOf(r.gmv), value: r.gmv, hint: r.ads === null ? "Gmax 광고 시트에 없는 제품" : `Ads spend ${won(r.ads)}`, extra: aovLocal(r.stat) }))}
      summaries={[
        ...[5, 10, 20].map(n => ({ label: `Top ${n} 매출 합계`, value: sumTop(n), shareLabel: "샵 전체 매출 대비", share: shareOf(sumTop(n)) })),
      ]}
      emptyText="이 기간에 매출 데이터가 없어요"
      footer={
        <>
          {byProduct && "매출액 = GMV | by Product 시트의 같은 기간 매출액(광고·비광고 전체) · ROI = Gmax 광고 시트 GMV ÷ Ads spend (광고 시트에 없는 제품은 '-') · "}
          판매량 = GMV | by Product 시트의 같은 기간 주문수 · 매출액 비중 = 매출액 ÷ 같은 기간 샵 전체 매출(GMV | Daily 총 매출) · 객단가({region.currency}) = GMV | by Product 시트의 같은 기간 매출액 ÷ 주문수
          {fxRate ? ` · 환율 ₩${Math.round(fxRate).toLocaleString("ko-KR")}/${region.symbol} (같은 기간 총 매출 KRW ÷ ${region.currency})` : ""}
          {lastDate && endDate > lastDate && (
            <div>Gmax 광고 시트는 {lastDate}까지 모든 제품이 입력돼 있어요. 이후 날짜는 일부 제품만 반영될 수 있어요.</div>
          )}
        </>
      }
    />
  );
}
