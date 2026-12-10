"use client";

import type { FormEvent } from "react";
import type { CatalogRecord } from "../../types";
import { Field, FormActions } from "../../components/primitives";

export function CatalogEditForm({ record, onSubmit }: { record: CatalogRecord; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  return <form className="form-grid" onSubmit={onSubmit}><Field label="Reference" span={2}><input value={record.reference} disabled /></Field><Field label="Catalog collection"><select name="catalogType" defaultValue={record.catalogType}><option>Signature Collection 2026</option><option>Kitchen Collection 2026</option><option>Commercial Projects 2026</option></select></Field><Field label="Business purpose"><input name="purpose" defaultValue={record.purpose} required /></Field><Field label="Admin note" span={2}><textarea name="resolutionNote" defaultValue={record.resolutionNote ?? ""} rows={4} placeholder="Optional operational note" /></Field><FormActions submit="Save request changes" /></form>;
}

