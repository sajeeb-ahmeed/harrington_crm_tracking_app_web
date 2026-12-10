"use client";

import { useMemo, useState } from "react";

export type SortDirection = "asc" | "desc";
export type SortValue = string | number | null | undefined;

export function useListControls<T>(
  items: T[],
  sorters: Record<string, (item: T) => SortValue>,
  initialSort: string,
  defaultPageSize = 10,
) {
  const [sortKey, setSortKey] = useState(initialSort);
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);

  const sorted = useMemo(() => {
    const getter = sorters[sortKey];
    if (!getter) return items;
    return [...items].sort((left, right) => {
      const a = getter(left);
      const b = getter(right);
      const aValue = typeof a === "string" ? a.toLowerCase() : (a ?? "");
      const bValue = typeof b === "string" ? b.toLowerCase() : (b ?? "");
      if (aValue < bValue) return sortDirection === "asc" ? -1 : 1;
      if (aValue > bValue) return sortDirection === "asc" ? 1 : -1;
      return 0;
    });
  }, [items, sortDirection, sortKey, sorters]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageItems = sorted.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize,
  );

  const toggleSort = (key: string) => {
    setPage(1);
    if (key === sortKey) {
      setSortDirection((direction) => (direction === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDirection("asc");
    }
  };

  const changePageSize = (size: number) => {
    setPage(1);
    setPageSize(size);
  };

  return {
    pageItems,
    page: safePage,
    pageSize,
    totalPages,
    total: sorted.length,
    setPage,
    setPageSize: changePageSize,
    sortKey,
    sortDirection,
    toggleSort,
  };
}
