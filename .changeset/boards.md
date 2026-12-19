---
"@nota/desktop": patch
---

Boards: a saved view with `layout: board` and `group_by: <key>` shows as columns, one per value of that frontmatter key, with the view's notes as cards (parent folder note, checkbox progress, tags). Drag a card, or use its "Move to…" menu on a phone, and the key is written into the note. ⌘K has "New board…", "Show as board" / "Show as list" and "Move to column…"; `nota board <view>` prints a board in the terminal. Unknown keys in a view file now warn instead of failing the load. The index rebuilds once after the update.
