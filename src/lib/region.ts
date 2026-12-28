// 지역(미국·영국) 설정 — 두 파일 모두 같은 양식의 탭을 갖고 있고, 탭 gid만 다름
//  주소에 ?region=uk 가 있으면 영국, 없으면 미국

import { useSearchParams } from "next/navigation";

export type RegionKey = "us" | "uk";

// 매출 목표 시트 (보고 > 월 목표) — 연도마다 파일이 다름
export interface TargetSource {
  year: number;
  sheetId: string;
  gid: string;
  opts?: { lastRow?: number; stopAtBlank?: boolean };
}

export interface Region {
  key: RegionKey;
  label: string;
  flag: string;
  sheetId: string;
  dailyGid: string;    // GMV | Daily
  productGid: string;  // GMV | by Product
  sojaeGid: string;    // GMV | 소재
  gmaxGid: string;     // Gmax ads | by Product
  targets: TargetSource[]; // 연도별 매출 목표 시트 (27년 1월부터는 2027 파일의 '매출목표' 탭)
  currency: string;    // 현지 통화 (객단가 표시용)
  symbol: string;
  minDate?: string;    // 이 날짜("YYYYMMDD") 이전 일별 행은 무시 (영국 파일 위쪽에 미국 25년 데이터가 남아 있음)
  hasKpi: boolean;     // KPI 트랙킹 시트 연결 여부
  topBasis?: "product" | "gmax"; // 첫 화면 매출액 Top 20 순위 기준: GMV | by Product(전체 판매) 또는 Gmax 광고 시트 GMV(기본)
  aovForecast?: Record<string, number>; // 보고 > 주요지표 객단가(KRW) 마감예상 직접 입력값 { "YYYY-MM": 원 } — 진행 중인 달에만 적용, 달이 끝나면 시트 실적 사용
  liveFrom?: string;   // 샵 라이브 커머스 매출(GMV | Daily '1. Live' 열) 집계 시작 월 "YYYY-MM" — 없으면 보고 탭에 채널별 매출 행 숨김
}

export const REGIONS: Region[] = [
  {
    key: "us", label: "미국", flag: "🇺🇸",
    sheetId: "1hWShfZvys3FrsF0xGe4eJrCpTzJbueFDq5UMu8SQV24",
    dailyGid: "1032420248", productGid: "1578364048", sojaeGid: "367495503", gmaxGid: "799909766",
    targets: [
      { year: 2026, sheetId: "1hWShfZvys3FrsF0xGe4eJrCpTzJbueFDq5UMu8SQV24", gid: "275604972" },
      { year: 2027, sheetId: "1DAhLsMuUl25R-lLA40gQErcou6d2SOcY7eKp5Z6x528", gid: "1580355092", opts: { stopAtBlank: true } },
    ],
    currency: "USD", symbol: "$", hasKpi: true,
    aovForecast: { "2026-12": 40652 }, // 26.12.28 요청으로 직접 입력 (시트 계산값 37,848)
    liveFrom: "2026-11", // 라이브는 26년 11월부터 시작 (10월 이전 X열 값은 쓰지 않음)
  },
  {
    key: "uk", label: "영국", flag: "🇬🇧",
    sheetId: "1uwrbiCPg7OG7N38ZlYfClHeVD0gBI7RIeWLzpH7_hak",
    dailyGid: "0", productGid: "1578364048", sojaeGid: "803923784", gmaxGid: "1368594297",
    targets: [
      { year: 2026, sheetId: "1uwrbiCPg7OG7N38ZlYfClHeVD0gBI7RIeWLzpH7_hak", gid: "556675240", opts: { stopAtBlank: true } },
      { year: 2027, sheetId: "1-kdn8u3I4NMbgdWJm3YbuGH8bi5j3XjuFzfwiMPfZVk", gid: "977721755", opts: { stopAtBlank: true } },
    ],
    currency: "GBP", symbol: "£", minDate: "20260101", hasKpi: false,
    topBasis: "product", // 26.12.28 요청: 광고 시트에 열이 없는 제품도 순위에 나오도록
  },
];

export function regionOf(key: string | null | undefined): Region {
  return REGIONS.find(r => r.key === key) || REGIONS[0];
}

export function useRegion(): Region {
  const sp = useSearchParams();
  return regionOf(sp.get("region"));
}

export function sheetCsvUrl(sheetId: string, gid: string) {
  return `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`;
}

// 다른 페이지로 갈 때 지역 유지: 미국은 파라미터 없이, 영국은 ?region=uk
export function withRegion(path: string, region: Region, params?: URLSearchParams) {
  const p = new URLSearchParams(params);
  if (region.key !== "us") p.set("region", region.key); else p.delete("region");
  const q = p.toString();
  return q ? `${path}?${q}` : path;
}
