"use client";

import type { ReactNode } from "react";
import { useState } from "react";
import type { Activity } from "../types";
import type { SortDirection } from "../hooks/useListControls";
import { EmptyState, StatusPill } from "./primitives";

export function SortableHeader({
  label,
  sortKey,
  activeKey,
  direction,
  onSort,
}: {
  label: string;
  sortKey: string;
  activeKey: string;
  direction: SortDirection;
  onSort: (key: string) => void;
}) {
  const active = activeKey === sortKey;
  return (
    <th
      scope="col"
      aria-sort={
        active ? (direction === "asc" ? "ascending" : "descending") : "none"
      }
    >
      <button
        className="sort-button"
        type="button"
        onClick={() => onSort(sortKey)}
      >
        {label}
        <span aria-hidden="true">
          {active ? (direction === "asc" ? "↑" : "↓") : "↕"}
        </span>
      </button>
    </th>
  );
}

export function Pagination({
  page,
  pageSize,
  total,
  totalPages,
  onPage,
  onPageSize,
  pageSizes = [10, 20, 50],
}: {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  pageSizes?: number[];
}) {
  if (total === 0) return null;
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);
  return (
    <nav className="pagination" aria-label="List pagination">
      <p>
        Showing <strong>{start}–{end}</strong> of <strong>{total}</strong>
      </p>
      <div className="pagination-actions">
        <label>
          Rows
          <select
            value={pageSize}
            onChange={(event) => onPageSize(Number(event.target.value))}
          >
            {pageSizes.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => onPage(1)}
          disabled={page === 1}
          aria-label="First page"
        >
          «
        </button>
        <button
          type="button"
          onClick={() => onPage(page - 1)}
          disabled={page === 1}
          aria-label="Previous page"
        >
          ‹
        </button>
        <span>
          Page {page} of {totalPages}
        </span>
        <button
          type="button"
          onClick={() => onPage(page + 1)}
          disabled={page === totalPages}
          aria-label="Next page"
        >
          ›
        </button>
        <button
          type="button"
          onClick={() => onPage(totalPages)}
          disabled={page === totalPages}
          aria-label="Last page"
        >
          »
        </button>
      </div>
    </nav>
  );
}

export function PaginatedCollection<T>({
  items,
  renderItem,
  emptyTitle,
  emptyBody,
  pageSize = 5,
  pageSizes = [5, 10, 20],
  className = "detail-list",
}: {
  items: T[];
  renderItem: (item: T) => ReactNode;
  emptyTitle: string;
  emptyBody: string;
  pageSize?: number;
  pageSizes?: number[];
  className?: string;
}) {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(pageSize);
  const totalPages = Math.max(1, Math.ceil(items.length / size));
  const safePage = Math.min(page, totalPages);
  const pageItems = items.slice((safePage - 1) * size, safePage * size);
  return (
    <div className="paginated-collection">
      <div className={className}>
        {pageItems.map(renderItem)}
        {items.length === 0 && <EmptyState title={emptyTitle} body={emptyBody} />}
      </div>
      <Pagination
        page={safePage}
        pageSize={size}
        total={items.length}
        totalPages={totalPages}
        onPage={setPage}
        onPageSize={(next) => {
          setPage(1);
          setSize(next);
        }}
        pageSizes={pageSizes}
      />
    </div>
  );
}

export function MobileRecordCard({
  title,
  subtitle,
  status,
  meta,
  actions,
}: {
  title: string;
  subtitle: string;
  status: string;
  meta: { label: string; value: string }[];
  actions: ReactNode;
}) {
  return (
    <article className="mobile-record-card">
      <header>
        <div>
          <h3>{title}</h3>
          <p>{subtitle}</p>
        </div>
        <StatusPill status={status} />
      </header>
      <dl>
        {meta.map((item) => (
          <div key={item.label}>
            <dt>{item.label}</dt>
            <dd>{item.value}</dd>
          </div>
        ))}
      </dl>
      <footer className="row-actions">{actions}</footer>
    </article>
  );
}

export function groupActivities(activities: Activity[]) {
  const grouped: (Activity & { count: number })[] = [];
  for (const activity of activities) {
    const previous = grouped[grouped.length - 1];
    const sameGroup =
      previous &&
      previous.actorName === activity.actorName &&
      previous.action === activity.action &&
      previous.detail === activity.detail;
    if (sameGroup) previous.count += 1;
    else grouped.push({ ...activity, count: 1 });
  }
  return grouped;
}
