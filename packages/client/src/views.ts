import type { BoardColumn, Properties, ViewInfo, ViewSpec } from "./types.ts";

/**
 * A view as the server (`GET /views`) and the desktop bindings send it:
 * snake_case keys, mapped to ViewInfo by toViewInfo.
 */
export interface RawViewInfo {
  id: string;
  name: string;
  icon?: string;
  color?: string;
  svg?: string;
  where?: Properties;
  tag?: string;
  folder?: string;
  sort?: string;
  expand?: string;
  layout?: string;
  group_by?: string;
  columns?: BoardColumn[] | null;
  hidden?: string[] | null;
  card?: string[] | null;
  file: string;
  count: number;
  warnings?: string[] | null;
}

/** A ViewSpec as the server (`POST /views`) and the desktop bindings take it. */
export interface RawViewSpec {
  name: string;
  where?: Properties;
  tag?: string;
  folder?: string;
  sort?: string;
  layout?: string;
  group_by?: string;
}

/** Maps a new view's spec field by field to snake_case; unset fields stay out. */
export function fromViewSpec(s: ViewSpec): RawViewSpec {
  const r: RawViewSpec = { name: s.name };
  if (s.where && Object.keys(s.where).length) r.where = s.where;
  if (s.tag) r.tag = s.tag;
  if (s.folder) r.folder = s.folder;
  if (s.sort) r.sort = s.sort;
  if (s.layout) r.layout = s.layout;
  if (s.groupBy) r.group_by = s.groupBy;
  return r;
}

/** Maps one view field by field; optional fields stay absent when unset. */
export function toViewInfo(r: RawViewInfo): ViewInfo {
  const v: ViewInfo = { id: r.id, name: r.name, file: r.file, count: r.count };
  if (r.icon) v.icon = r.icon;
  if (r.color) v.color = r.color;
  if (r.svg) v.svg = r.svg;
  if (r.where) v.where = r.where;
  if (r.tag) v.tag = r.tag;
  if (r.folder) v.folder = r.folder;
  if (r.sort) v.sort = r.sort;
  if (r.expand) v.expand = r.expand;
  if (r.layout) v.layout = r.layout;
  if (r.group_by) v.groupBy = r.group_by;
  if (r.columns?.length)
    v.columns = r.columns.map((c) =>
      c.label ? { value: c.value, label: c.label } : { value: c.value },
    );
  if (r.hidden?.length) v.hidden = [...r.hidden];
  if (r.card?.length) v.card = [...r.card];
  if (r.warnings?.length) v.warnings = [...r.warnings];
  return v;
}
