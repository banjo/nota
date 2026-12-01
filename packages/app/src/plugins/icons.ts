import {
  Archive,
  Bookmark,
  Calendar,
  Check,
  Clipboard,
  Clock,
  FilePlus,
  FileText,
  Flag,
  Folder,
  Hash,
  Heart,
  Inbox,
  Lightbulb,
  Link,
  List,
  type LucideIcon,
  PenLine,
  Puzzle,
  Search,
  Sparkles,
  Star,
  Sun,
  Tag,
  Wand,
} from "lucide-react";

/**
 * The icons a plugin command may name, the same list as
 * internal/plugins/icons.json (a test keeps them equal). Plugins without
 * one get the puzzle piece.
 */
export const PLUGIN_ICONS: Readonly<Record<string, LucideIcon>> = {
  archive: Archive,
  bookmark: Bookmark,
  calendar: Calendar,
  check: Check,
  clipboard: Clipboard,
  clock: Clock,
  "file-plus": FilePlus,
  "file-text": FileText,
  flag: Flag,
  folder: Folder,
  hash: Hash,
  heart: Heart,
  inbox: Inbox,
  lightbulb: Lightbulb,
  link: Link,
  list: List,
  "pen-line": PenLine,
  puzzle: Puzzle,
  search: Search,
  sparkles: Sparkles,
  star: Star,
  sun: Sun,
  tag: Tag,
  wand: Wand,
};

export const pluginIcon = (name?: string): LucideIcon =>
  (name && Object.hasOwn(PLUGIN_ICONS, name) ? PLUGIN_ICONS[name] : undefined) ?? Puzzle;
