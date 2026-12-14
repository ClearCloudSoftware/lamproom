/**
 * Markdown → ParsedTask[]. Pure.
 *
 * Rules the parser follows (lifted from docs/Lamproom/Intake And Import/
 * Backlog File Shapes.md and the markdown adapter section of
 * docs/superpowers/specs/2026-11-14-task-source-port-design.md):
 *
 *   - `##` headings open tasks; a file with no `##` takes its `###` headings as tasks instead (their sections are
 *     then at depth 4). `#` and deeper headings do not open tasks.
 *   - A `##` with no text of its own before its first `###` is a group, not a task, unless its heading
 *     carries an `{#id ...}` block (then it is a task too): each `###` under it that is not
 *     a section name (acceptance, non-goals) opens a task, with its sections at depth 4. Under a `##` that has text,
 *     `###` headings are sections.
 *   - Prose before the first `##` is dropped.
 *   - Shape B: a `##` whose body has `- **Title** — text` bullets only groups
 *     them; each bold bullet is a task (separators `-`, `–`, `—`, `:`), and
 *     the sub-sections below attach to the last bullet.
 *   - Between one `##` and the next, the task's content is:
 *       * depth-3 heading "Acceptance criteria" / "AC" / "Done when" → list
 *         items into ParsedTask.acceptanceCriteria.
 *       * depth-3 heading "Non-goals" / "Out of scope" → list items into
 *         ParsedTask.nonGoals.
 *       * Any other content before the first special section → the body.
 *       * A section with any other heading stays in the body, heading and all; the lists under the special
 *         sections are not part of it.
 *   - A trailing `{#slug}` at the end of a heading becomes the explicit
 *     upstream id. It is the `importKey` directly, bypassing deriveImportKey.
 *     After the id the block may also carry `.bug|.task|.story|.epic` (the
 *     task's type) and `parent=<key>` (its parent's key): `{#id .story parent=intl}`.
 *     A block with any other token, or two types or parents, is not an
 *     attribute block and stays in the title.
 *     Markdown's UpstreamKeyPolicy is 'never' — the explicit path is the
 *     only way to get a key that isn't a title slug.
 *   - Two tasks with the same explicit `{#slug}` throws (a file-level error).
 *     Two tasks with the same title get `-2`, `-3` suffixes via deriveImportKey.
 *
 * Body preservation: bodies are sliced from the original source string via
 * mdast position offsets. This preserves backticks, dollar signs and any
 * other content verbatim — the parser never re-serialises. Satisfies the
 * trust-boundary rule that ticket content is data, not instructions.
 */

import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { deriveImportKey, slugify, TASK_TYPES, type ImportKeyHint } from '@lamproom/core';
import type { ParsedTask, SourceId, TaskType } from '@lamproom/core';

interface MdastPosition {
  start: { offset?: number };
  end: { offset?: number };
}

interface MdastNode {
  type: string;
  depth?: number;
  value?: string;
  children?: MdastNode[];
  position?: MdastPosition;
}

const EXPLICIT_ID_RE = /^(.*?)\s*\{#([a-z0-9][a-z0-9-]*)((?:\s+(?:\.[a-z]+|parent=[a-z0-9][a-z0-9-]*))*)\}\s*$/;
const AFTER_BOLD_RE = /^[ \t]*\{#[^}\n]*\}/;
const ACCEPTANCE_RE = /^(acceptance criteria|ac|done when)\s*:?$/i;
const NON_GOALS_RE = /^(non[- ]goals?|out of scope)\s*:?$/i;
/** A GitHub task-list box, `[ ] ` or `[x] `: remark without GFM leaves it as text in front of the bold title. */
const TASK_BOX_RE = /^\[[ xX]\][ \t]+$/;
const POLICY_NEVER = { trust: 'never' as const };

/** A task before its key: what the file (or the importer agent) says. `id`: an explicit id, used as the key as is. */
export interface UnkeyedTask {
  title: string;
  id?: string;
  type?: TaskType;
  /** The parent's key in the same source. */
  parentId?: string;
  body?: string;
  acceptanceCriteria?: string[];
  nonGoals?: string[];
  /** Where the task's `[ ]`/`[x]` box sits in the file (the offset of its `[`), when a bold bullet has one. */
  box?: { at: number; ticked: boolean };
}

/** The tasks of `content`, a ticked box (`- [x] **Title**`) marking its task done: `extras.statusCategory: 'done'`. */
export function parseMarkdown(content: string, sourceId: SourceId): ParsedTask[] {
  return parseWithBoxes(content, sourceId).map((t) => t.task);
}

/** The parser's tasks, each with where its box sits (`box`) when it has one. In file order, like `parseMarkdown`. */
function parseWithBoxes(content: string, sourceId: SourceId): Array<{ task: ParsedTask; box?: { at: number; ticked: boolean } }> {
  const raw = rawTasks(content);
  return keyMarkdownTasks(raw, sourceId).map((task, i) => {
    const box = raw[i]!.box;
    if (box?.ticked) task.extras = { ...task.extras, statusCategory: 'done' };
    return { task, ...(box && { box }) };
  });
}

function rawTasks(file: string): UnkeyedTask[] {
  const content = file.replace(/^\uFEFF/, ''); // the parser's offsets count from after a BOM
  const tree = unified().use(remarkParse).parse(content) as unknown as MdastNode;
  const children = tree.children ?? [];

  // Tasks are `##`; a file with no `##` takes `###` (and its sections are then one level deeper).
  const depth = children.some((n) => n.type === 'heading' && n.depth === 2) ? 2 : 3;

  // Find the spans: [startIndex, endIndex) of each task in `children`.
  const spans: Span[] = [];
  let currentStart: number | undefined;
  for (let i = 0; i < children.length; i++) {
    const node = children[i]!;
    if (node.type === 'heading' && node.depth === depth) {
      if (currentStart !== undefined) {
        spans.push({ heading: children[currentStart]!, from: currentStart + 1, to: i });
      }
      currentStart = i;
    }
  }
  if (currentStart !== undefined) {
    spans.push({ heading: children[currentStart]!, from: currentStart + 1, to: children.length });
  }

  const raw: UnkeyedTask[] = [];
  for (const span of spans.flatMap((s) => (depth === 2 ? groupSpans(s, children) : [s]))) {
    // `## Out of scope` says what no task does; it is not one, and nor are its bullets.
    if (NON_GOALS_RE.test(textContent(span.heading).trim())) continue;
    const { runs, acceptanceCriteria, nonGoals } = splitSpan(span, children, span.group ? 4 : depth + 1);
    const bodyNodes = runs.flat();
    const fields = {
      ...(acceptanceCriteria.length > 0 && { acceptanceCriteria }),
      ...(nonGoals.length > 0 && { nonGoals }),
    };

    // Bullets count only before the first section: a `### Notes` below them is no list of tasks.
    const bullets = (runs[0] ?? []).flatMap((n) => (n.type === 'list' ? (n.children ?? []).filter(isBoldItem) : []));
    if (bullets.length > 0) {
      // Shape B: the heading only groups; the sub-sections belong to the last bullet.
      bullets.forEach((item, i) => {
        const { title, attrs, block } = splitBullet(item);
        if (title === '') return;
        const body = bulletBody(content, item, block);
        const box = boxOf(item, content);
        raw.push({
          title,
          ...attrs,
          ...(box && { box }),
          ...(body !== undefined && { body }),
          ...(i === bullets.length - 1 && fields),
        });
      });
      continue;
    }

    const { title, ...attrs } = splitTitleAndExplicitId(textContent(span.heading));
    if (title === '') continue;
    const body = bodyNodes.length > 0 ? runs.filter((r) => r.length > 0).map((r) => sliceSource(content, r)).join('\n\n') : undefined;
    raw.push({ title, ...attrs, ...(body !== undefined && { body }), ...fields });
  }

  return raw;
}

interface Span {
  heading: MdastNode;
  from: number;
  to: number;
  /** The task is a `###` under a `##` group, so its sections are at depth 4 (and a `###` section name still counts). */
  group?: boolean;
}

const isSectionName = (node: MdastNode): boolean => {
  const text = textContent(node).trim();
  return ACCEPTANCE_RE.test(text) || NON_GOALS_RE.test(text);
};

/** An HTML comment alone, `<!-- … -->`: a note to readers of the file, not text of the task's own. */
const isComment = (n: MdastNode | undefined) => n?.type === 'html' && /^<!--[\s\S]*-->$/.test((n.value ?? '').trim());

/**
 * A `##` span with no text of its own (an HTML comment doesn't count) before a `###` that isn't a section name is a
 * group: its tasks are the `###`s.
 */
function groupSpans(span: Span, children: MdastNode[]): Span[] {
  let at = span.from;
  while (at < span.to && isComment(children[at])) at++;
  const first = children[at];
  if (NON_GOALS_RE.test(textContent(span.heading).trim())) return [span]; // `## Out of scope` is skipped whole
  if (at >= span.to || first?.type !== 'heading' || first.depth !== 3 || isSectionName(first)) return [span];
  const starts: number[] = [];
  for (let i = span.from; i < span.to; i++) {
    const n = children[i]!;
    if (n.type === 'heading' && n.depth === 3 && !isSectionName(n)) starts.push(i);
  }
  const tasks = starts.map((at, k) => ({ heading: children[at]!, from: at + 1, to: starts[k + 1] ?? span.to, group: true }));
  // A group heading that carries an `{#id ...}` block is an item on purpose: it stays a task, with no body.
  const own = splitTitleAndExplicitId(textContent(span.heading)).id !== undefined;
  return own ? [{ heading: span.heading, from: span.from, to: span.from }, ...tasks] : tasks;
}

/**
 * Keys tasks in file order: an explicit id is the key as is (two of the same throw), otherwise the title's slug,
 * with `-2`, `-3` on repeats. The parser and the importer agent's output both go through here.
 */
export function keyMarkdownTasks(raw: UnkeyedTask[], sourceId: SourceId): ParsedTask[] {
  const seenKeys = new Set<string>();
  const explicitIds = new Set<string>();
  return raw.map(({ title, id, type, parentId, body, acceptanceCriteria, nonGoals }) => {
    const hint: ImportKeyHint = { titleSlug: slugify(title) };
    if (id !== undefined) {
      if (explicitIds.has(id)) throw new Error(`markdown source: duplicate explicit id '${id}'`);
      explicitIds.add(id);
      hint.upstream = id;
      seenKeys.add(id);
    }
    const importKey = id ?? deriveImportKey(sourceId, hint, POLICY_NEVER, seenKeys);
    const task: ParsedTask = { importKey, title, _hint: hint };
    if (type !== undefined) task.type = type;
    if (parentId !== undefined) task.parentKey = parentId;
    if (body !== undefined) task.body = body;
    if (acceptanceCriteria !== undefined && acceptanceCriteria.length > 0) task.acceptanceCriteria = acceptanceCriteria;
    if (nonGoals !== undefined && nonGoals.length > 0) task.nonGoals = nonGoals;
    return task;
  });
}

/** Where the bold title sits in a list item's first paragraph: first, or after a task-list box. -1: no bold title. */
function boldAt(item: MdastNode): number {
  const first = item.children?.[0];
  if (first?.type !== 'paragraph') return -1;
  const kids = first.children ?? [];
  const i = kids[0]?.type === 'text' && TASK_BOX_RE.test(kids[0].value ?? '') ? 1 : 0;
  return kids[i]?.type === 'strong' ? i : -1;
}

/** A bold bullet's task-list box: the offset of its `[`, and whether it is ticked. */
function boxOf(item: MdastNode, content: string): { at: number; ticked: boolean } | undefined {
  if (boldAt(item) !== 1) return undefined;
  const at = item.children![0]!.children![0]!.position?.start.offset;
  return at !== undefined && /^\[[ xX]\]/.test(content.slice(at, at + 3)) ? { at, ticked: content[at + 1] !== ' ' } : undefined;
}

/** A list item that opens with bold text: `- **Title** — text`, or `- [ ] **Title.** text`. */
const isBoldItem = (item: MdastNode): boolean => boldAt(item) >= 0;

/**
 * A bullet's title and attributes. The `{#id ...}` block sits inside the bold (`**Title {#id}**`) or right after it
 * (`**Title** {#id .bug} — text`); `block` is the text after the bold that held it, to keep it out of the body.
 * A title written as a sentence, `**Add a todo.**` or `**Add a todo:**`, loses its closing `.` or `:`.
 */
function splitBullet(item: MdastNode): { title: string; attrs: Omit<ReturnType<typeof splitTitleAndExplicitId>, 'title'>; block?: string } {
  const i = boldAt(item);
  const [strong, next] = item.children![0]!.children!.slice(i, i + 2);
  const inside = splitTitleAndExplicitId(textContent(strong!));
  const block = inside.id === undefined && next?.type === 'text' ? next.value?.match(AFTER_BOLD_RE)?.[0] : undefined;
  const bare = (title: string) => title.replace(/\s*[.:]$/, '');
  if (block) {
    const { title, ...attrs } = splitTitleAndExplicitId(`${inside.title} ${block.trim()}`);
    if (attrs.id !== undefined) return { title: bare(title), attrs, block };
  }
  const { title, ...attrs } = inside;
  return { title: bare(title), attrs };
}

/** The item's text after its bold title and separator, verbatim from the source; a `{#id ...}` block that followed the bold is not part of it. */
function bulletBody(content: string, item: MdastNode, block?: string): string | undefined {
  const from = item.children![0]!.children![boldAt(item)]!.position?.end.offset;
  const to = item.position?.end.offset;
  if (from === undefined || to === undefined) return undefined;
  let text = content.slice(from, to);
  if (block) text = text.replace(/^[ \t]*\{#[^}\n]*\}/, '');
  const body = text.replace(/^[ \t]*[-–—:]?[ \t]*/, '').trim();
  return body === '' ? undefined : body;
}

/**
 * A task's content: `runs` is the body, in stretches, the first being the text before any section (a section the parser doesn't know stays in the body, between
 * stretches that were taken out as acceptance criteria or non-goals).
 */
function splitSpan(
  span: Span,
  children: MdastNode[],
  sectionDepth: number,
): { runs: MdastNode[][]; acceptanceCriteria: string[]; nonGoals: string[] } {
  const runs: MdastNode[][] = [[]];
  const acceptanceCriteria: string[] = [];
  const nonGoals: string[] = [];
  let mode: 'body' | 'acceptance' | 'non_goals' = 'body';

  for (let i = span.from; i < span.to; i++) {
    const node = children[i]!;
    // In a group a `###` left in the span is a section name; the tasks themselves are cut out before.
    if (node.type === 'heading' && (node.depth === sectionDepth || (span.group && node.depth === 3))) {
      const headingText = textContent(node).trim();
      if (ACCEPTANCE_RE.test(headingText)) {
        mode = 'acceptance';
        continue;
      }
      if (NON_GOALS_RE.test(headingText)) {
        mode = 'non_goals';
        continue;
      }
      // Any other section stays in the body, heading included.
      if (mode !== 'body') runs.push([]);
      mode = 'body';
      runs[runs.length - 1]!.push(node);
      continue;
    }
    if (mode === 'body' && node.type !== 'heading') runs[runs.length - 1]!.push(node);
    else if (mode === 'acceptance' && node.type === 'list') acceptanceCriteria.push(...listItems(node));
    else if (mode === 'non_goals' && node.type === 'list') nonGoals.push(...listItems(node));
  }

  return { runs, acceptanceCriteria, nonGoals };
}

function listItems(listNode: MdastNode): string[] {
  const items: string[] = [];
  for (const item of listNode.children ?? []) {
    items.push(textContent(item).trim());
  }
  return items;
}

function textContent(node: MdastNode): string {
  if (node.value !== undefined) return node.value;
  if (!node.children) return '';
  return node.children.map(textContent).join('');
}

function splitTitleAndExplicitId(headingText: string): { title: string; id?: string; type?: TaskType; parentId?: string } {
  const trimmed = headingText.trim();
  const match = trimmed.match(EXPLICIT_ID_RE);
  if (match) {
    const tokens = match[3]!.split(/\s+/).filter(Boolean);
    const types = tokens.filter((t) => t.startsWith('.')).map((t) => t.slice(1));
    const parents = tokens.filter((t) => t.startsWith('parent=')).map((t) => t.slice(7));
    if (types.length <= 1 && parents.length <= 1 && types.every((t) => (TASK_TYPES as readonly string[]).includes(t))) {
      return {
        title: match[1]!.trim(),
        id: match[2]!,
        ...(types[0] && { type: types[0] as TaskType }),
        ...(parents[0] && { parentId: parents[0] }),
      };
    }
  }
  return { title: trimmed };
}

function sliceSource(content: string, nodes: MdastNode[]): string {
  const first = nodes[0]!;
  const last = nodes[nodes.length - 1]!;
  const start = first.position?.start.offset;
  const end = last.position?.end.offset;
  if (start === undefined || end === undefined) return '';
  return content.slice(start, end).replace(/\s+$/, '');
}

/** `tickBoxOrWhy`'s `why` for a box that is ticked already: not a problem, so a caller may leave it unsaid. */
export const ALREADY_TICKED = 'the box is already ticked';

/**
 * Ticks the box of the task `key` (else the one whose title makes the same slug as `title`, when exactly one does) in
 * `content`: `- [ ] **Title**` becomes `- [x] **Title**`, and no other byte changes. `why` when it does not: no such
 * task, a task with no box, a box that is already ticked, a title that two tasks share.
 */
export function tickBoxOrWhy(content: string, key: string, title: string): { text: string } | { why: string } {
  let found: ReturnType<typeof parseWithBoxes>;
  try {
    found = parseWithBoxes(content, 'markdown');
  } catch (e) {
    return { why: (e as Error).message };
  }
  let hit = found.find((f) => f.task.importKey === key);
  if (!hit) {
    const same = found.filter((f) => slugify(f.task.title) === slugify(title));
    if (same.length > 1) return { why: `${same.length} tasks in the file have that title` };
    hit = same[0];
  }
  if (!hit) return { why: 'no task with that key or title is in the file' };
  if (!hit.box) return { why: 'the task has no box to tick' };
  if (hit.box.ticked) return { why: ALREADY_TICKED };
  const at = hit.box.at + (content.startsWith('\uFEFF') ? 1 : 0); // offsets count from after a BOM
  return { text: `${content.slice(0, at + 1)}x${content.slice(at + 2)}` };
}

/** `tickBoxOrWhy`'s text, or `undefined` when the box is not ticked. */
export function tickBox(content: string, key: string, title: string): string | undefined {
  const r = tickBoxOrWhy(content, key, title);
  return 'text' in r ? r.text : undefined;
}

/** The parser's keys of the tasks whose box is ticked; none when the file does not parse. For the importer agent's tasks, which carry no box. */
export function tickedKeys(content: string): Set<string> {
  try {
    return new Set(parseWithBoxes(content, 'markdown').filter((f) => f.box?.ticked).map((f) => f.task.importKey));
  } catch {
    return new Set();
  }
}
