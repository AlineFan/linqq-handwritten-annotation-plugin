"use strict";

const {
  Plugin,
  Modal,
  Notice,
  Setting,
  PluginSettingTab,
  MarkdownView,
  Menu,
  editorInfoField
} = require("obsidian");
const { Decoration, EditorView, WidgetType } = require("@codemirror/view");
const { StateField } = require("@codemirror/state");
const { ensureSyntaxTree } = require("@codemirror/language");

// Keep the production entry point self-contained. Obsidian loads main.js in a
// plugin sandbox where relative CommonJS modules are not consistently resolved.
const COLORS = ["amber", "blue", "green", "red", "purple"];
const PLACEMENTS = ["auto", "top", "bottom", "left", "right"];
const ANNOTATION_SOURCE =
  '<span class="va-annotation va-color-(' +
  COLORS.join("|") +
  ') va-place-(' +
  PLACEMENTS.join("|") +
  ')" data-va-note="([^"]*)"(?: data-va-id="([^"]*)")?( data-va-part="next")?>|</span>|<span\\b[^>]*>';

const DEFAULT_SETTINGS = { defaultColor: "blue", annotationPosition: "auto" };

const MESSAGES = {
  en: {
    modal: {
      addTitle: "Add annotation",
      editTitle: "Edit annotation",
      noteLabel: "Annotation text",
      notePlaceholder: "Enter an annotation, for example: Key conclusion",
      colorLabel: "Color",
      targetLabel: "Selected text",
      positionHint: "Applies to all annotations in this vault.",
      cancel: "Cancel",
      add: "Add",
      save: "Save"
    },
    colors: {
      amber: "Amber",
      blue: "Blue",
      green: "Green",
      red: "Red",
      purple: "Purple"
    },
    settings: {
      annotationPosition: "Annotation position",
      auto: "Above or below paragraphs",
      left: "All on the left",
      right: "All on the right",
      defaultColor: "Default color",
      defaultColorDescription: "Color selected by default when adding an annotation"
    },
    commands: {
      add: "Add a handwritten annotation to selected text",
      edit: "Edit the annotation at the selection or cursor",
      remove: "Remove the annotation at the selection or cursor (keep text)"
    },
    actions: {
      add: "Add annotation",
      edit: "Edit",
      editSelected: "Edit selected annotation",
      remove: "Delete",
      removeKeepText: "Delete annotation (keep text)",
      removeSelectedKeepText: "Delete selected annotation (keep text)"
    },
    notices: {
      enterNote: "Enter annotation text",
      openMarkdown: "Open a Markdown note first",
      selectText: "Select the text you want to annotate first",
      incompatibleSelection: "The selection already contains an annotation or incompatible HTML",
      literalSelection: "Select regular text outside code, formulas and link targets. Keep table selections within one cell.",
      missingStyles: "Handwritten annotation styles did not load. Check that styles.css matches the installed plugin.",
      whitespaceOnly: "The selection cannot contain only spaces",
      added: "Annotation added",
      updated: "Annotation updated",
      removed: "Annotation deleted; the original text was kept",
      fileNotFound: "The note containing this annotation could not be found",
      annotationNotFound: "The selected annotation could not be found. Reopen the note and try again.",
      annotationChanged: "The annotation has changed. Select it again."
    },
    accessibility: {
      rail: "Handwritten annotation rail",
      target: "Annotated text: {text}"
    }
  },
  zh: {
    modal: {
      addTitle: "添加批注",
      editTitle: "编辑批注",
      noteLabel: "批注文字",
      notePlaceholder: "输入批注，例如：核心结论",
      colorLabel: "颜色",
      targetLabel: "批注对象",
      positionHint: "应用于当前仓库的全部批注。",
      cancel: "取消",
      add: "添加",
      save: "保存"
    },
    colors: {
      amber: "橙色",
      blue: "蓝色",
      green: "绿色",
      red: "红色",
      purple: "紫色"
    },
    settings: {
      annotationPosition: "批注位置",
      auto: "段落上下（自动）",
      left: "全部靠左",
      right: "全部靠右",
      defaultColor: "默认颜色",
      defaultColorDescription: "添加批注时预先选中的颜色"
    },
    commands: {
      add: "为所选文字添加手写批注",
      edit: "编辑所选或光标处的批注",
      remove: "删除所选或光标处的批注（保留正文）"
    },
    actions: {
      add: "添加批注",
      edit: "编辑",
      editSelected: "编辑所选批注",
      remove: "删除",
      removeKeepText: "删除批注（保留正文）",
      removeSelectedKeepText: "删除所选批注（保留正文）"
    },
    notices: {
      enterNote: "请输入批注文字",
      openMarkdown: "请先打开 Markdown 文档",
      selectText: "请先选中要批注的文字",
      incompatibleSelection: "选区已经包含批注或不兼容的 HTML",
      literalSelection: "请选中普通正文，避免在代码、公式或链接目标内部插入批注。表格中请选取单个单元格内的文字。",
      missingStyles: "手写批注样式未加载，请检查插件目录中的 styles.css 是否存在并与插件版本一致。",
      whitespaceOnly: "选区不能只包含空格",
      added: "批注已添加",
      updated: "批注已更新",
      removed: "批注已删除，正文已保留",
      fileNotFound: "找不到批注所在文档",
      annotationNotFound: "找不到所选批注，请重新打开文档后再试",
      annotationChanged: "批注已发生变化，请重新选择"
    },
    accessibility: {
      rail: "手写批注栏",
      target: "批注对象：{text}"
    }
  }
};

function normalizeLocale(locale) {
  return /^zh(?:[-_]|$)/i.test(String(locale || "")) ? "zh" : "en";
}

function detectLocale() {
  let storedLocale = "";
  try {
    storedLocale =
      typeof window !== "undefined" && window.localStorage
        ? window.localStorage.getItem("language") || ""
        : "";
  } catch (_error) {
    storedLocale = "";
  }
  const browserLocale =
    typeof navigator !== "undefined" && navigator.language ? navigator.language : "";
  return normalizeLocale(storedLocale || browserLocale);
}

function getMessage(locale, key, variables = {}) {
  const read = (catalog) =>
    key
      .split(".")
      .reduce(
        (value, part) => (value && value[part] !== undefined ? value[part] : null),
        catalog
      );
  const message = read(MESSAGES[locale]) ?? read(MESSAGES.en) ?? key;
  return String(message).replace(/\{(\w+)\}/g, (_match, name) =>
    variables[name] === undefined ? `{${name}}` : String(variables[name])
  );
}

function annotationRegex() {
  return new RegExp(ANNOTATION_SOURCE, "g");
}

function escapeAttribute(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r/g, "&#13;")
    .replace(/\n/g, "&#10;")
    .replace(/\|/g, "&#124;");
}

function decodeAttribute(value) {
  return String(value)
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#13;/g, "\r")
    .replace(/&#10;/g, "\n")
    .replace(/&#124;/g, "|")
    .replace(/&amp;/g, "&");
}

function createAnnotationId() {
  return `va-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildAnnotation(text, note, color, placement = "auto", id = "", continuation = false) {
  if (!COLORS.includes(color)) throw new Error(`Unsupported color: ${color}`);
  if (!PLACEMENTS.includes(placement)) {
    throw new Error(`Unsupported placement: ${placement}`);
  }
  const idAttribute = id ? ` data-va-id="${escapeAttribute(id)}"` : "";
  const part = continuation ? ' data-va-part="next"' : "";
  return `<span class="va-annotation va-color-${color} va-place-${placement}" data-va-note="${escapeAttribute(note)}"${idAttribute}${part}>${text}</span>`;
}

function annotateSelection(selected, startColumn, note, color) {
  const id = createAnnotationId();
  const multiline = /[\r\n]/.test(selected);
  let continuation = false;
  return selected.replace(/[^\r\n]+/g, (line, offset) => {
    // Leave list, task, quote and heading prefixes outside inline HTML.
    const startsLine = multiline && (offset > 0 || startColumn === 0);
    if (startsLine && /^\s*(?:([-*_])\s*(?:\1\s*){2,}|=+)\s*$/.test(line)) return line;
    const prefix = startsLine
      ? line.match(/^\s*(?:>\s*)*(?:(?:[-+*]|\d+[.)])\s+(?:\[.\]\s+)?)?(?:#{1,6}\s+)?/)[0]
      : line.match(/^\s*/)[0];
    const text = line.slice(prefix.length).trimEnd();
    if (!text) return line;
    const span = buildAnnotation(
      text, continuation ? "" : note, color, multiline ? "top" : "auto", id, continuation
    );
    continuation = true;
    return prefix + span + line.slice(prefix.length + text.length);
  });
}

function updateAnnotation(annotation, note, color) {
  const id = annotation.id || createAnnotationId();
  return replaceParts(annotation, (part) =>
    buildAnnotation(part.text, part.continuation ? "" : note, color, part.placement, id, part.continuation)
  );
}

// Pair the tags before grouping lines. A nested span closes before its parent.
function annotationParts(source) {
  const stack = [];
  const parts = [];
  for (const match of source.matchAll(annotationRegex())) {
    if (match[0] === "</span>") {
      const part = stack.pop();
      if (part) {
        part.contentEnd = match.index;
        part.end = match.index + match[0].length;
        part.text = source.slice(part.contentStart, part.contentEnd);
      }
    } else if (match[1]) {
      const part = {
        start: match.index,
        contentStart: match.index + match[0].length,
        color: match[1],
        placement: match[2],
        note: decodeAttribute(match[3]),
        id: decodeAttribute(match[4] || ""),
        continuation: Boolean(match[5])
      };
      stack.push(part);
      parts.push(part);
    } else {
      stack.push(null);
    }
  }
  return parts.filter((part) => part.end !== undefined);
}

// Replace just this group's wrappers, preserving inner annotations and line prefixes.
function replaceParts(annotation, render) {
  let result = "";
  let cursor = annotation.start;
  for (const part of annotation.parts) {
    result += annotation.full.slice(cursor - annotation.start, part.start - annotation.start);
    result += render(part);
    cursor = part.end;
  }
  return result;
}

function annotationGroups(source) {
  const groups = [];
  const byId = new Map();
  for (const part of annotationParts(source)) {
    const group = part.continuation && byId.get(part.id);
    if (group && group.end <= part.start) {
      group.parts.push(part);
      group.end = part.end;
    } else {
      const next = { ...part, parts: [part] };
      groups.push(next);
      if (part.id) byId.set(part.id, next);
    }
  }
  for (const group of groups) {
    group.full = source.slice(group.start, group.end);
    group.text = replaceParts(group, (part) => part.text);
  }
  return groups;
}

function findAnnotationAtOffset(source, offset) {
  return findAnnotationOverlappingRange(source, offset, offset);
}

function findAnnotationOverlappingRange(source, startOffset, endOffset) {
  let found = null;
  for (const group of annotationGroups(source)) {
    if (startOffset >= group.start && startOffset < group.end && endOffset <= group.end) {
      found = group;
    } else if (!found && startOffset < group.end && endOffset > group.start) {
      found = group;
    }
  }
  return found;
}

function findAnnotationByIdentity(source, identity) {
  let fallback = null;
  for (const annotation of annotationGroups(source)) {
    if (identity.id) {
      if (annotation.id === identity.id) return annotation;
      continue;
    }
    if (
      !fallback &&
      annotation.text.replace(/<\/?span\b[^>]*>/g, "") === identity.text &&
      annotation.note === identity.note &&
      annotation.color === identity.color
    ) {
      fallback = annotation;
    }
  }
  return fallback;
}

function getAnnotationColor(element) {
  return COLORS.find((color) => element.classList.contains(`va-color-${color}`)) || "blue";
}

function getAnnotationPlacement(element) {
  return (
    PLACEMENTS.find((placement) => element.classList.contains(`va-place-${placement}`)) ||
    "auto"
  );
}

function identityFromElement(element) {
  return {
    id: element.getAttribute("data-va-id") || "",
    text: element.textContent || "",
    note: element.getAttribute("data-va-note") || "",
    color: getAnnotationColor(element),
    placement: getAnnotationPlacement(element)
  };
}

function visibleTextLength(value) {
  return String(value)
    .replace(/<[^>]*>/g, "")
    .replace(/[*_~`#>\[\]()]/g, "")
    .trim().length;
}

function annotationAnchorOnLine(source, line, annotation) {
  const lineSource = source.slice(line.from, line.to);
  const beforeSource = source.slice(line.from, annotation.start);
  const total = Math.max(visibleTextLength(lineSource), 1);
  const before = visibleTextLength(beforeSource);
  const target = Math.max(visibleTextLength(annotation.text), 1);
  return Math.max(0.02, Math.min(0.98, (before + target / 2) / total));
}

function distributeAnnotations(annotations) {
  const distributed = { top: [], bottom: [] };
  const ordered = [...annotations].sort(
    (a, b) =>
      Number(a.anchorRatio ?? 0.5) - Number(b.anchorRatio ?? 0.5) ||
      Number(a.start ?? 0) - Number(b.start ?? 0)
  );
  const unmeasuredAutomatic = ordered.filter(
    (annotation) =>
      annotation.placement !== "top" &&
      annotation.placement !== "left" &&
      annotation.placement !== "bottom" &&
      annotation.placement !== "right" &&
      annotation.preferredSide !== "top" &&
      annotation.preferredSide !== "bottom"
  );
  const topUnmeasuredCount = Math.ceil(unmeasuredAutomatic.length / 2);
  let unmeasuredIndex = 0;

  for (const annotation of ordered) {
    let side;
    if (annotation.placement === "top" || annotation.placement === "left") {
      side = "top";
    } else if (annotation.placement === "bottom" || annotation.placement === "right") {
      side = "bottom";
    } else if (annotation.preferredSide === "top" || annotation.preferredSide === "bottom") {
      side = annotation.preferredSide;
    } else {
      side = unmeasuredIndex < topUnmeasuredCount ? "top" : "bottom";
      unmeasuredIndex += 1;
    }
    distributed[side].push(annotation);
  }
  return distributed;
}

function getEditorSourcePath(viewOrState) {
  const state = viewOrState.state || viewOrState;
  const info = state.field(editorInfoField, false);
  return (info && info.file && info.file.path) || "";
}

// Live Preview puts rendered HTML in a non-editable widget. Its browser
// selection can be nonempty while CodeMirror still has a cursor elsewhere.
function renderedOffset(cm, node, offset, parts) {
  const widget = node.parentElement?.closest(".cm-html-embed");
  if (!widget || !cm.contentDOM.contains(widget) || node.nodeType !== 3) return null;
  const start = cm.posAtDOM(node, 0);
  const outer = parts.find((part) => part.start === start);
  if (!outer) return null;
  const before = node.ownerDocument.createRange();
  before.selectNodeContents(widget);
  before.setEnd(node, 0);
  let remaining = before.toString().length;
  // Match the actual text node, including its position among repeated phrases.
  for (const match of outer.text.matchAll(/<[^>]+>|[^<]+|</g)) {
    if (match[0].startsWith("<") && match[0].endsWith(">")) continue;
    if (remaining === 0 && match[0] === node.nodeValue) {
      return outer.contentStart + match.index + offset;
    }
    remaining -= match[0].length;
  }
  return null;
}

function annotationSelection(editor) {
  const cm = editor.cm;
  const dom = cm?.dom?.ownerDocument.getSelection();
  const range = dom?.rangeCount && !dom.isCollapsed ? dom.getRangeAt(0) : null;
  const rendered = range && cm.contentDOM.contains(range.startContainer) &&
    range.startContainer.parentElement?.closest(".va-annotation");
  if (!rendered && !editor.getSelection()) return null;
  const source = editor.getValue();
  const groups = annotationGroups(source);
  let from, to;
  if (rendered) {
    const parts = groups.flatMap((group) => group.parts);
    from = renderedOffset(cm, range.startContainer, range.startOffset, parts);
    to = renderedOffset(cm, range.endContainer, range.endOffset, parts);
    if (from === null || to === null) return null;
  } else {
    from = editor.posToOffset(editor.getCursor("from"));
    to = editor.posToOffset(editor.getCursor("to"));
  }
  let ranges = [{ from, to }];
  let parent = null;
  for (const group of groups) {
    if (from >= group.end || to <= group.start) continue;
    const first = group.parts.findIndex((part) => from >= part.contentStart && from < part.contentEnd);
    const last = group.parts.findIndex((part) => to > part.contentStart && to <= part.contentEnd);
    if (first < 0 || last < first) return null;
    parent = group;
    ranges = group.parts.slice(first, last + 1).map((part) => ({
      from: Math.max(from, part.contentStart),
      to: Math.min(to, part.contentEnd)
    }));
  }
  const text = ranges.map((r) => source.slice(r.from, r.to)).join("\n");
  return { from, to, ranges, text, parent, original: source.slice(from, to) };
}

// Reading view treats HTML inside these Markdown tokens as literal text.
function isLiteralSelection(editor, from, to) {
  const state = editor.cm?.state;
  if (!state) return false;
  const tree = ensureSyntaxTree(state, to);
  if (!tree) return false;
  let literal = false;
  tree.iterate({
    from,
    to,
    enter(node) {
      if (node.to <= from || node.from >= to) return;
      if (/hmd-codeblock|hmd-indented-code|HyperMD-math|hmd-table-sep/i.test(node.name)) {
        literal = true;
      } else if (
        (node.from <= from || node.to >= to) &&
        /(?:^|_)(inline-code|math|hmd-internal-link|url)(?:_|$)/.test(node.name) &&
        !node.name.includes("formatting")
      ) {
        literal = true;
      }
    }
  });
  return literal;
}

class AnnotationRailWidget extends WidgetType {
  constructor(plugin, annotations, sourcePath, placement) {
    super();
    this.plugin = plugin;
    this.annotations = annotations;
    this.sourcePath = sourcePath;
    this.placement = placement;
    this.signature = `${placement}\u0003${annotations
      .map((annotation) =>
        [
          annotation.id,
          annotation.note,
          annotation.color,
          annotation.text,
          annotation.anchorRatio
        ].join("\u0001")
      )
      .join("\u0002")}`;
  }

  eq(other) {
    return other instanceof AnnotationRailWidget && other.signature === this.signature;
  }

  toDOM(view) {
    const doc = view.dom.ownerDocument;
    return this.plugin.createAnnotationRail(
      this.annotations,
      this.sourcePath || getEditorSourcePath(view),
      doc,
      "editor",
      this.placement
    );
  }

  ignoreEvent() {
    return true;
  }
}

// A block widget may only sit outside the paragraph or list, never between its lines.
function editorBlock(source, line) {
  let { from, to } = line;
  const boundary = /^\s*$|^ {0,3}(?:#{1,6}(?:\s|$)|```|~~~|---\s*$)/;
  if (boundary.test(source.slice(from, to))) return { from, to };
  const listItem = /^[ \t]*(?:[-+*]|\d+[.)])[ \t]+/;
  const list = listItem.test(source.slice(from, to));
  while (from > 0) {
    let start = source.lastIndexOf("\n", from - 2) + 1;
    const previous = source.slice(start, from - 1);
    if (list && !previous.trim() && start > 0) {
      const earlier = source.lastIndexOf("\n", start - 2) + 1;
      if (!listItem.test(source.slice(earlier, start - 1))) break;
      start = earlier;
    } else if (boundary.test(previous)) break;
    from = start;
  }
  while (to < source.length) {
    const next = source.indexOf("\n", to + 1);
    const end = next < 0 ? source.length : next;
    const following = source.slice(to + 1, end);
    if (list && !following.trim() && end < source.length) {
      if (!listItem.test(source.slice(end + 1))) break;
    } else if (boundary.test(following)) break;
    to = end;
  }
  return { from, to };
}

function buildEditorRailDecorations(state, plugin) {
  const source = state.doc.toString();
  const blocks = [];
  let block;
  for (const annotation of annotationParts(source)) {
    if (annotation.continuation) continue;
    const line = state.doc.lineAt(annotation.start);
    if (!block || line.from > block.to) {
      block = { ...editorBlock(source, line), annotations: [] };
      blocks.push(block);
    }
    annotation.anchorRatio = annotationAnchorOnLine(source, line, annotation);
    const nearerTop = block.from === line.from && block.to === line.to
      ? annotation.anchorRatio <= 0.5
      : line.from - block.from <= block.to - line.to;
    annotation.preferredSide = nearerTop ? "top" : "bottom";
    block.annotations.push(annotation);
  }

  const sourcePath = getEditorSourcePath(state);
  const decorations = [];
  for (const { from, to, annotations } of blocks) {
    const distributed = distributeAnnotations(annotations);
    if (distributed.top.length) {
      decorations.push(
        Decoration.widget({
          widget: new AnnotationRailWidget(plugin, distributed.top, sourcePath, "top"),
          block: true,
          side: -100
        }).range(from)
      );
    }
    if (distributed.bottom.length) {
      decorations.push(
        Decoration.widget({
          widget: new AnnotationRailWidget(plugin, distributed.bottom, sourcePath, "bottom"),
          block: true,
          side: 100
        }).range(to)
      );
    }
  }
  return Decoration.set(decorations, true);
}

function createEditorRailExtension(plugin) {
  // Block widgets affect vertical layout. CodeMirror requires them to be
  // provided synchronously by a StateField, not by a ViewPlugin.
  const rails = StateField.define({
    create(state) {
      return buildEditorRailDecorations(state, plugin);
    },
    update(decorations, transaction) {
      if (!transaction.docChanged) return decorations;
      return buildEditorRailDecorations(transaction.state, plugin);
    },
    provide: (field) => EditorView.decorations.from(field)
  });

  const interactions = EditorView.domEventHandlers({
    click(event, view) {
      const annotation = event.target.closest && event.target.closest(".va-annotation");
      if (!annotation) return false;
      plugin.selectRenderedAnnotation(annotation, null);
      return false;
    },
    dblclick(event, view) {
      const annotation = event.target.closest && event.target.closest(".va-annotation");
      if (!annotation) return false;
      event.preventDefault();
      plugin.editRenderedAnnotation(
        getEditorSourcePath(view),
        identityFromElement(annotation),
        annotation.ownerDocument
      );
      return true;
    },
    contextmenu(event, view) {
      const annotation = event.target.closest && event.target.closest(".va-annotation");
      if (!annotation || !view.state.selection.main.empty ||
          !annotation.ownerDocument.getSelection()?.isCollapsed) return false;
      event.preventDefault();
      plugin.showRenderedAnnotationMenu(
        event,
        getEditorSourcePath(view),
        identityFromElement(annotation),
        annotation.ownerDocument
      );
      return true;
    }
  });

  return [rails, interactions];
}

class AnnotationModal extends Modal {
  constructor(app, plugin, initial, onSubmit) {
    super(app);
    this.plugin = plugin;
    this.state = { ...initial };
    this.onSubmit = onSubmit;
    this.colorButtons = new Map();
  }

  onOpen() {
    const { contentEl } = this;
    this.modalEl.addClass("va-modal-shell");
    contentEl.empty();
    contentEl.addClass("va-modal");
    contentEl.createEl("h2", {
      text: this.plugin.t(this.state.editing ? "modal.editTitle" : "modal.addTitle")
    });

    const field = contentEl.createDiv({ cls: "va-note-field" });
    field.createEl("label", {
      text: this.plugin.t("modal.noteLabel"),
      attr: { for: "va-note-input" }
    });
    const input = field.createEl("textarea", {
      cls: "va-note-input",
      attr: {
        id: "va-note-input",
        rows: "3",
        placeholder: this.plugin.t("modal.notePlaceholder"),
        autocomplete: "off",
        spellcheck: "false"
      }
    });
    input.value = this.state.note || "";
    input.addEventListener("input", () => {
      this.state.note = input.value;
    });

    const colorSection = contentEl.createDiv({ cls: "va-color-section" });
    colorSection.createDiv({
      cls: "va-field-label",
      text: this.plugin.t("modal.colorLabel")
    });
    const palette = colorSection.createDiv({ cls: "va-color-palette" });
    for (const color of COLORS) {
      const colorLabel = this.plugin.t(`colors.${color}`);
      const button = palette.createEl("button", {
        cls: `va-color-choice va-color-${color}`,
        attr: {
          type: "button",
          "aria-label": colorLabel,
          title: colorLabel
        }
      });
      button.createSpan({ cls: "va-color-swatch" });
      button.addEventListener("click", () => {
        this.state.color = color;
        this.updateColorSelection();
      });
      this.colorButtons.set(color, button);
    }
    this.updateColorSelection();

    let position = this.plugin.settings.annotationPosition;
    new Setting(contentEl)
      .setName(this.plugin.t("settings.annotationPosition"))
      .setDesc(this.plugin.t("modal.positionHint"))
      .addDropdown((dropdown) => {
        for (const value of ["auto", "left", "right"]) {
          dropdown.addOption(value, this.plugin.t(`settings.${value}`));
        }
        dropdown.setValue(position).onChange((value) => {
          position = value;
        });
      });

    const selectedText = this.state.text || "";
    const excerpt = selectedText.length > 42 ? `${selectedText.slice(0, 42)}…` : selectedText;
    const target = contentEl.createDiv({ cls: "va-selected-text" });
    target.createSpan({
      cls: "va-selected-text-label",
      text: this.plugin.t("modal.targetLabel")
    });
    target.createSpan({ cls: "va-selected-text-value", text: excerpt });

    const actions = contentEl.createDiv({ cls: "va-modal-actions" });
    const cancel = actions.createEl("button", {
      text: this.plugin.t("modal.cancel"),
      attr: { type: "button" }
    });
    cancel.addEventListener("click", () => this.close());
    const submit = actions.createEl("button", {
      cls: "mod-cta",
      text: this.plugin.t(this.state.editing ? "modal.save" : "modal.add"),
      attr: { type: "button" }
    });
    const { note: originalNote, color: originalColor } = this.state;
    const submitForm = async () => {
      const note = (this.state.note || "").trim();
      if (!note) {
        new Notice(this.plugin.t("notices.enterNote"));
        input.focus();
        return;
      }
      const noteChanged = !this.state.editing || note !== originalNote || this.state.color !== originalColor;
      const result = noteChanged && this.onSubmit({ ...this.state, note, placement: "auto" });
      this.close();
      if (noteChanged && (await result) === false) return;
      if (position !== this.plugin.settings.annotationPosition) {
        this.plugin.settings.annotationPosition = position;
        this.plugin.refreshAnnotationPosition();
        await this.plugin.saveSettings();
      }
    };
    submit.addEventListener("click", submitForm);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        submitForm();
      }
    });
    window.setTimeout(() => {
      input.focus();
      input.select();
    }, 20);
  }

  updateColorSelection() {
    for (const [color, button] of this.colorButtons) {
      const selected = color === this.state.color;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-pressed", selected ? "true" : "false");
    }
  }

  onClose() {
    this.contentEl.empty();
  }
}

class VisualAnnotationsSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName(this.plugin.t("settings.defaultColor"))
      .setDesc(this.plugin.t("settings.defaultColorDescription"))
      .addDropdown((dropdown) => {
        for (const color of COLORS) {
          dropdown.addOption(color, this.plugin.t(`colors.${color}`));
        }
        dropdown.setValue(this.plugin.settings.defaultColor).onChange(async (value) => {
          this.plugin.settings.defaultColor = value;
          await this.plugin.saveSettings();
        });
      });
  }
}

module.exports = class VisualAnnotationsPlugin extends Plugin {
  async onload() {
    this.locale = detectLocale();
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.selectionDismissalDocuments = new WeakSet();
    this.pendingMargins = new WeakSet();
    this.registerEditorExtension(createEditorRailExtension(this));
    // Keep the gutter stable when Obsidian unmounts off-screen annotations.
    const syncMargins = () => {
      for (const { view } of this.app.workspace.getLeavesOfType("markdown")) {
        this.syncMargin(view);
      }
    };
    this.app.workspace.onLayoutReady(syncMargins);
    this.registerEvent(this.app.workspace.on("file-open", syncMargins));
    this.registerEvent(this.app.workspace.on("editor-change", (_, view) => this.syncMargin(view)));

    this.addCommand({
      id: "add-visual-annotation",
      name: this.t("commands.add"),
      editorCheckCallback: (checking, editor) => {
        const selection = annotationSelection(editor);
        if (!selection) return false;
        if (!checking) this.addAnnotation(editor, selection);
        return true;
      }
    });

    this.addCommand({
      id: "edit-visual-annotation",
      name: this.t("commands.edit"),
      editorCheckCallback: (checking, editor) => {
        const annotation = this.getActiveAnnotation(editor);
        if (!annotation) return false;
        if (!checking) this.editAnnotation(editor, annotation);
        return true;
      }
    });

    this.addCommand({
      id: "remove-visual-annotation",
      name: this.t("commands.remove"),
      editorCheckCallback: (checking, editor) => {
        const annotation = this.getActiveAnnotation(editor);
        if (!annotation) return false;
        if (!checking) this.removeAnnotation(editor, annotation);
        return true;
      }
    });

    this.addRibbonIcon("message-square-plus", this.t("actions.add"), () => {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view) {
        new Notice(this.t("notices.openMarkdown"));
        return;
      }
      this.addAnnotation(view.editor);
    });

    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor) => {
        const selection = annotationSelection(editor);
        const annotation = selection ? selection.parent : this.getActiveAnnotation(editor);
        if (selection) {
          menu.addItem((item) =>
            item
              .setTitle(this.t("actions.add"))
              .setIcon("message-square-plus")
              .onClick(() => this.addAnnotation(editor, selection))
          );
        }
        if (annotation) {
          menu.addItem((item) =>
            item
              .setTitle(this.t("actions.editSelected"))
              .setIcon("pencil")
              .onClick(() => this.editAnnotation(editor, annotation))
          );
          menu.addItem((item) =>
            item
              .setTitle(this.t("actions.removeSelectedKeepText"))
              .setIcon("eraser")
              .onClick(() => this.removeAnnotation(editor, annotation))
          );
        }
      })
    );

    this.registerMarkdownPostProcessor((element, context) => {
      this.renderAnnotations(element, context);
    });

    this.addSettingTab(new VisualAnnotationsSettingTab(this.app, this));
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  onunload() {
    for (const { view } of this.app.workspace.getLeavesOfType("markdown")) {
      if (view instanceof MarkdownView) delete view.contentEl.dataset.vaPosition;
    }
  }

  syncMargin(view) {
    if (!(view instanceof MarkdownView)) return;
    const side = this.settings.annotationPosition;
    const data = view.contentEl.dataset;
    if (side !== "auto" && view.getViewData().includes('<span class="va-annotation ')) {
      if (data.vaPosition !== side) data.vaPosition = side;
    } else if (data.vaPosition) {
      delete data.vaPosition;
    }
  }

  refreshAnnotationPosition() {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      this.syncMargin(leaf.view);
      const rails = leaf.view.containerEl.querySelectorAll(".va-annotation-rail");
      for (const rail of rails) this.setRailPosition(rail);
      for (const rail of rails) this.layoutAnnotationRail(rail);
    }
  }

  setRailPosition(rail) {
    const side = this.settings.annotationPosition;
    if (side === "left" || side === "right") {
      rail.dataset.vaMargin = side;
      // Obsidian enforces paint containment on non-editable CodeMirror blocks
      // with important priority. Margin labels must paint outside the block.
      if (rail.classList.contains("va-editor-rail")) {
        rail.style.setProperty("contain", "none", "important");
      }
      rail.style.height = "";
      rail.style.minHeight = "";
    } else {
      delete rail.dataset.vaMargin;
      rail.style.removeProperty("contain");
    }
  }

  t(key, variables = {}) {
    return getMessage(this.locale || "en", key, variables);
  }

  getActiveAnnotation(editor) {
    const source = editor.getValue();
    const from = editor.posToOffset(editor.getCursor("from"));
    const to = editor.posToOffset(editor.getCursor("to"));
    if (from !== to) return findAnnotationOverlappingRange(source, from, to);
    return findAnnotationAtOffset(source, from);
  }

  addAnnotation(editor, selection = annotationSelection(editor)) {
    if (!selection) {
      new Notice(this.t(editor.getSelection() ? "notices.incompatibleSelection" : "notices.selectText"));
      return;
    }
    const { from, to, text: selected, original, ranges } = selection;
    if (selected.includes('<span class="va-annotation') || selected.includes("</span>")) {
      new Notice(this.t("notices.incompatibleSelection"));
      return;
    }

    const text = selected.trim();
    if (!text) {
      new Notice(this.t("notices.whitespaceOnly"));
      return;
    }
    const contentFrom = from + selected.length - selected.trimStart().length;
    const contentTo = to - (selected.length - selected.trimEnd().length);
    if (isLiteralSelection(editor, contentFrom, contentTo)) {
      new Notice(this.t("notices.literalSelection"));
      return;
    }

    const startColumn = editor.offsetToPos(from).ch;
    new AnnotationModal(
      this.app,
      this,
      {
        editing: false,
        text,
        note: "",
        color: this.settings.defaultColor,
        placement: "auto"
      },
      ({ note, color }) => {
        if (editor.getValue().slice(from, to) !== original) {
          new Notice(this.t("notices.annotationChanged"));
          return false;
        }
        let replacement;
        if (ranges.length === 1) {
          replacement = annotateSelection(selected, startColumn, note, color);
        } else {
          // Preserve the parent's closing/opening tags between selected lines.
          const id = createAnnotationId();
          let cursor = from;
          replacement = ranges.map((range, index) => {
            const gap = original.slice(cursor - from, range.from - from);
            const body = original.slice(range.from - from, range.to - from);
            cursor = range.to;
            return gap + buildAnnotation(body, index ? "" : note, color, "top", id, index > 0);
          }).join("");
        }
        if (replacement === original) {
          new Notice(this.t("notices.whitespaceOnly"));
          return false;
        }
        editor.replaceRange(replacement, editor.offsetToPos(from), editor.offsetToPos(to));
        new Notice(this.t("notices.added"));
      }
    ).open();
  }

  editAnnotation(editor, annotation) {
    new AnnotationModal(
      this.app,
      this,
      {
        editing: true,
        text: annotation.text.replace(/<\/?span\b[^>]*>/g, ""),
        note: annotation.note,
        color: annotation.color,
        placement: "auto"
      },
      ({ note, color }) => {
        const source = editor.getValue();
        const replacement = updateAnnotation(annotation, note, color);
        const next =
          source.slice(0, annotation.start) + replacement + source.slice(annotation.end);
        editor.setValue(next);
        const start = editor.offsetToPos(annotation.start);
        const end = editor.offsetToPos(annotation.start + replacement.length);
        editor.setSelection(start, end);
        new Notice(this.t("notices.updated"));
      }
    ).open();
  }

  removeAnnotation(editor, annotation) {
    const source = editor.getValue();
    const next = source.slice(0, annotation.start) + annotation.text + source.slice(annotation.end);
    editor.setValue(next);
    const start = editor.offsetToPos(annotation.start);
    const end = editor.offsetToPos(annotation.start + annotation.text.length);
    editor.setSelection(start, end);
    new Notice(this.t("notices.removed"));
  }

  renderAnnotations(element, context) {
    const annotations = Array.from(element.querySelectorAll(".va-annotation"));
    if (!annotations.length) return;
    this.ensureSelectionDismissalHandlers(element.ownerDocument);

    const grouped = new Map();
    for (const annotation of annotations) {
      const container = annotation.closest(".el-ul, .el-ol") ||
        annotation.closest("p, li, blockquote, td") || annotation.parentElement;
      if (!container) continue;
      if (!grouped.has(container)) grouped.set(container, []);
      grouped.get(container).push(annotation);
    }

    for (const [container, items] of grouped) {
      this.scheduleRenderedAnnotationRails(container, items, context.sourcePath);
      for (const annotation of items) {
        annotation.addClass("va-interactive");
        annotation.setAttribute("role", "button");
        annotation.setAttribute("tabindex", "0");
        const identity = identityFromElement(annotation);
        annotation.addEventListener("click", (event) => {
          event.stopPropagation();
          this.selectRenderedAnnotation(annotation, null);
        });
        annotation.addEventListener("dblclick", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.editRenderedAnnotation(context.sourcePath, identity, annotation.ownerDocument);
        });
        annotation.addEventListener("contextmenu", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.showRenderedAnnotationMenu(
            event,
            context.sourcePath,
            identity,
            annotation.ownerDocument
          );
        });
      }
    }
  }

  scheduleRenderedAnnotationRails(container, items, sourcePath) {
    const doc = container.ownerDocument;
    const view = doc.defaultView;
    const maxMountAttempts = 12;
    let mountAttempt = 0;
    const schedule = (callback) => {
      if (view && typeof view.requestAnimationFrame === "function") {
        view.requestAnimationFrame(callback);
      } else {
        setTimeout(callback, 0);
      }
    };
    const render = () => {
      if (container.isConnected === false) {
        mountAttempt += 1;
        if (mountAttempt < maxMountAttempts) schedule(render);
        return;
      }
      Array.from(container.children || [])
        .filter((child) => child.classList.contains("va-reading-rail"))
        .forEach((rail) => rail.remove());

      const containerRect = container.getBoundingClientRect();
      const railItems = items
        .filter((annotation) => !annotation.getAttribute("data-va-part"))
        .map((annotation) => ({
          ...identityFromElement(annotation),
          targetElement: annotation,
          ...this.measureRenderedTarget(annotation, containerRect)
        }));
      const distributed = distributeAnnotations(railItems);
      if (distributed.top.length) {
        container.prepend(
          this.createAnnotationRail(distributed.top, sourcePath, doc, "reading", "top")
        );
      }
      if (distributed.bottom.length) {
        container.append(
          this.createAnnotationRail(distributed.bottom, sourcePath, doc, "reading", "bottom")
        );
      }
    };

    schedule(render);
  }

  measureRenderedTarget(annotation, containerRect) {
    const rects = Array.from(annotation.getClientRects());
    const first = rects[0] || annotation.getBoundingClientRect();
    const last = rects[rects.length - 1] || first;
    const width = Math.max(containerRect.width, 1);
    const anchorRatio = Math.max(
      0.02,
      Math.min(0.98, (first.left + first.width / 2 - containerRect.left) / width)
    );
    const containerTop = Number(containerRect.top) || 0;
    const containerBottom =
      Number.isFinite(containerRect.bottom)
        ? containerRect.bottom
        : containerTop + (Number(containerRect.height) || 0);
    const firstTop = Number(first.top) || 0;
    const lastBottom =
      Number.isFinite(last.bottom) ? last.bottom : (Number(last.top) || 0) + (Number(last.height) || 0);
    const topDistance = Math.max(0, firstTop - containerTop);
    const bottomDistance = Math.max(0, containerBottom - lastBottom);
    return {
      anchorRatio,
      preferredSide: topDistance <= bottomDistance ? "top" : "bottom"
    };
  }

  createAnnotationRail(annotations, sourcePath, doc, mode, placement = "top") {
    this.ensureSelectionDismissalHandlers(doc);
    const rail = doc.createElement("span");
    rail.className = `va-annotation-rail va-${mode}-rail va-side-${placement}`;
    rail.dataset.vaPlacement = placement;
    this.setRailPosition(rail);
    rail.setAttribute("contenteditable", "false");
    rail.setAttribute("aria-description", this.t("accessibility.rail"));

    annotations.forEach((annotation, index) => {
      const item = doc.createElement("span");
      item.className = `va-rail-item va-color-${annotation.color}`;
      item.style.setProperty("--va-rotate", `${[-4, 3, -2, 4, -3][index % 5]}deg`);
      item.dataset.vaId = annotation.id || "";
      item.dataset.vaNote = annotation.note;
      item.dataset.vaText = annotation.text;
      item.dataset.vaAnchorRatio = String(annotation.anchorRatio ?? 0.5);
      item.style.setProperty("--va-anchor-ratio", String(annotation.anchorRatio ?? 0.5));
      item._vaTargetElement = annotation.targetElement || null;

      const noteButton = doc.createElement("button");
      noteButton.className = "va-rail-note";
      noteButton.type = "button";
      noteButton.title = this.t("accessibility.target", {
        text: annotation.text.replace(/<\/?span\b[^>]*>/g, "")
      });

      const noteText = doc.createElement("span");
      noteText.className = "va-rail-note-text";
      noteText.textContent = annotation.note;

      const arrow = doc.createElement("span");
      arrow.className = "va-rail-arrow";
      arrow.setAttribute("aria-hidden", "true");
      noteButton.append(noteText, arrow);

      const actions = doc.createElement("span");
      actions.className = "va-rail-actions";
      const edit = doc.createElement("button");
      edit.className = "va-rail-action";
      edit.type = "button";
      edit.textContent = this.t("actions.edit");
      const remove = doc.createElement("button");
      remove.className = "va-rail-action va-rail-delete";
      remove.type = "button";
      remove.textContent = this.t("actions.remove");
      actions.append(edit, remove);
      item.append(noteButton, actions);
      rail.append(item);

      const select = (event) => {
        event.stopPropagation();
        if (actions.hidden) {
          this.showRenderedAnnotationMenu(event, sourcePath, annotation, doc);
          return;
        }
        rail.querySelectorAll(".va-rail-item.is-selected").forEach((node) => {
          node.classList.remove("is-selected");
        });
        item.classList.add("is-selected");
        const target = annotation.targetElement ||
          (rail.dataset.vaMargin && this.findRenderedTarget(item, rail.getBoundingClientRect()));
        if (target) {
          this.selectRenderedAnnotation(target, null);
        }
      };
      noteButton.addEventListener("click", select);
      edit.addEventListener("click", (event) => {
        event.stopPropagation();
        this.editRenderedAnnotation(sourcePath, annotation, item.ownerDocument);
      });
      remove.addEventListener("click", (event) => {
        event.stopPropagation();
        this.removeRenderedAnnotation(sourcePath, annotation);
      });
    });
    this.scheduleAnnotationRailLayout(rail);
    return rail;
  }

  scheduleAnnotationRailLayout(rail) {
    const view = rail.ownerDocument.defaultView;
    const run = () => this.layoutAnnotationRail(rail);
    if (view && typeof view.requestAnimationFrame === "function") {
      view.requestAnimationFrame(run);
    } else {
      setTimeout(run, 0);
    }
    const fonts = rail.ownerDocument.fonts;
    if (fonts && fonts.ready && typeof fonts.ready.then === "function") {
      fonts.ready.then(run).catch(() => {});
    }
    const ResizeObserverClass = view && view.ResizeObserver;
    if (typeof ResizeObserverClass === "function") {
      let lastWidth = 0;
      const observer = new ResizeObserverClass((entries) => {
        if (!rail.isConnected) {
          observer.disconnect();
          return;
        }
        const width = entries[0] ? entries[0].contentRect.width : rail.getBoundingClientRect().width;
        if (Math.abs(width - lastWidth) < 0.5) return;
        lastWidth = width;
        run();
      });
      observer.observe(rail);
      rail._vaResizeObserver = observer;
    }
  }

  findRenderedTarget(item, railRect) {
    if (item._vaTargetElement && item._vaTargetElement.isConnected !== false) {
      return item._vaTargetElement;
    }
    const scope = item.closest?.(".cm-content") || item.ownerDocument;
    const candidates = Array.from(scope.querySelectorAll(".va-annotation")).filter(
      (node) => {
        if (node.hasAttribute("data-va-part")) return false;
        const idMatches = item.dataset.vaId && node.getAttribute("data-va-id") === item.dataset.vaId;
        const legacyMatches =
          !item.dataset.vaId &&
          node.getAttribute("data-va-note") === item.dataset.vaNote &&
          node.textContent === item.dataset.vaText;
        return idMatches || legacyMatches;
      }
    );
    if (!candidates.length) return null;
    const railCenter = railRect.top + railRect.height / 2;
    return candidates.sort((a, b) => {
      const aRect = a.getBoundingClientRect();
      const bRect = b.getBoundingClientRect();
      return (
        Math.abs(aRect.top + aRect.height / 2 - railCenter) -
        Math.abs(bRect.top + bRect.height / 2 - railCenter)
      );
    })[0];
  }

  // Resolve collisions across all blocks in one pane, without spacing out the prose.
  scheduleMarginLayout(rail) {
    const pane = rail.closest(".cm-scroller, .markdown-preview-view");
    if (!pane || this.pendingMargins.has(pane)) return;
    this.pendingMargins.add(pane);
    pane.ownerDocument.defaultView.requestAnimationFrame(() => {
      this.pendingMargins.delete(pane);
      if (!pane.isConnected || !pane.clientWidth) return;
      const left = this.settings.annotationPosition === "left";
      const bounds = pane.getBoundingClientRect();
      const gutter = pane.ownerDocument.defaultView.getComputedStyle(pane);
      const width = Math.min(240, parseFloat(left ? gutter.paddingLeft : gutter.paddingRight) - 16);
      const column = pane.querySelector(".cm-content, .markdown-preview-sizer").getBoundingClientRect();
      const x = left
        ? Math.max(bounds.left + 8, column.left - width - 8)
        : Math.min(bounds.left + pane.clientWidth - width - 8, column.right + 8);
      const entries = [];
      for (const row of pane.querySelectorAll(".va-annotation-rail[data-va-margin]")) {
        const box = row.getBoundingClientRect();
        if (!box.width) continue;
        row.style.setProperty("--va-margin-width", `${width}px`);
        row.style.setProperty("--va-margin-x", `${x - box.left}px`);
        for (const item of row.querySelectorAll(".va-rail-item")) {
          const target = this.findRenderedTarget(item, box);
          const top = target?.getClientRects()[0]?.top ?? box.top;
          entries.push({ item, box, top });
        }
      }
      entries.sort((a, b) => a.top - b.top);
      let bottom = -Infinity;
      for (const entry of entries) {
        entry.y = Math.max(entry.top, bottom);
        bottom = entry.y + entry.item.getBoundingClientRect().height + 10;
      }
      for (const { item, y, box } of entries) {
        item.style.setProperty("--va-margin-y", `${y - box.top}px`);
      }
    });
  }

  layoutAnnotationRail(rail) {
    if (!rail.isConnected) return;
    const view = rail.ownerDocument?.defaultView;
    const missingStyles = view?.getComputedStyle(rail).position === "static";
    const stylesChanged = missingStyles !== Boolean(rail.dataset.vaUnstyled);
    if (stylesChanged) {
      if (missingStyles) rail.dataset.vaUnstyled = "true";
      else delete rail.dataset.vaUnstyled;
      // Native Obsidian buttons otherwise force long annotations onto one line.
      rail.querySelectorAll(".va-rail-note").forEach((button) => {
        button.style.whiteSpace = missingStyles ? "pre-wrap" : "";
        button.style.overflowWrap = missingStyles ? "anywhere" : "";
        button.style.maxWidth = missingStyles ? "100%" : "";
        button.style.height = missingStyles ? "auto" : "";
      });
      rail.querySelectorAll(".va-rail-actions").forEach((actions) => {
        actions.hidden = missingStyles;
      });
    }
    if (missingStyles) {
      // Obsidian may mount editor widgets before loading the plugin stylesheet.
      if (stylesChanged) {
        view.setTimeout(() => {
          if (!rail.isConnected || !rail.dataset.vaUnstyled) return;
          if (view.getComputedStyle(rail).position !== "static") {
            this.layoutAnnotationRail(rail);
          } else if (!this.warnedMissingStyles) {
            this.warnedMissingStyles = true;
            new Notice(this.t("notices.missingStyles"));
          }
        }, 1500);
      }
      return;
    }
    if (rail.dataset.vaMargin) {
      this.scheduleMarginLayout(rail);
      return;
    }
    const railRect = rail.getBoundingClientRect();
    if (!railRect.width) return;
    const isTop = rail.dataset.vaPlacement !== "bottom";
    const entries = Array.from(rail.querySelectorAll(".va-rail-item")).map((item) => {
      let ratio = Number(item.dataset.vaAnchorRatio || 0.5);
      const itemRect = item.getBoundingClientRect();
      const target = this.findRenderedTarget(item, railRect);
      let desiredX = ratio * itemRect.width;
      if (target) {
        const rects = Array.from(target.getClientRects());
        const targetRect =
          (isTop ? rects[0] : rects[rects.length - 1]) || target.getBoundingClientRect();
        desiredX = targetRect.left + targetRect.width / 2 - itemRect.left;
      }
      const marker = item.querySelector(".va-rail-note");
      const label = item.querySelector(".va-rail-note-text");
      const markerWidth = Math.min(
        marker ? marker.getBoundingClientRect().width : 0,
        itemRect.width
      );
      // Reserve the side margins for rotation and hover scaling.
      const markerHalf = markerWidth / 2;
      const inset = Math.min(itemRect.width / 2, markerHalf + 10);
      const markerX = Math.max(inset, Math.min(itemRect.width - inset, desiredX));
      return {
        item,
        label,
        tall: label && label.offsetHeight > 120,
        markerX,
        arrowShift: desiredX - markerX,
        left: markerX - markerHalf,
        right: markerX + markerHalf,
        height: Math.max(itemRect.height, 68)
      };
    });

    entries.sort((a, b) => a.left - b.left);
    const laneEnds = [];
    const horizontalGap = 20;
    for (const entry of entries) {
      let lane = laneEnds.findIndex((right) => entry.left >= right + horizontalGap);
      if (lane === -1) lane = laneEnds.length;
      laneEnds[lane] = entry.right;
      entry.lane = lane;
    }

    const laneCount = Math.max(laneEnds.length, 1);
    const laneHeight = Math.max(72, ...entries.map((entry) => entry.height + 4));
    const railHeight = laneCount * laneHeight;
    rail.style.height = `${railHeight}px`;
    rail.style.minHeight = `${railHeight}px`;

    for (const entry of entries) {
      const displayLane = isTop ? laneCount - 1 - entry.lane : entry.lane;
      const connectorExtra = isTop
        ? (laneCount - 1 - displayLane) * laneHeight
        : displayLane * laneHeight;
      entry.item.dataset.vaLane = String(displayLane);
      if (entry.label) entry.label.classList.toggle("va-tall-note", entry.tall);
      entry.item.style.setProperty("--va-marker-x", `${entry.markerX}px`);
      entry.item.style.setProperty("--va-arrow-shift", `${entry.arrowShift}px`);
      entry.item.style.setProperty("--va-arrow-length", `${38 + connectorExtra}px`);
      const alignToProse = isTop ? laneHeight - entry.height - 4 : 0;
      entry.item.style.setProperty("--va-lane-y", `${displayLane * laneHeight + alignToProse}px`);
    }
  }

  selectRenderedAnnotation(annotation, callout) {
    const doc = annotation.ownerDocument;
    doc.querySelectorAll(".va-annotation.is-selected").forEach((node) => {
      node.removeClass("is-selected");
      node.setAttribute("aria-selected", "false");
    });
    doc.querySelectorAll(".va-rail-item.is-selected").forEach((node) => {
      node.classList.remove("is-selected");
    });
    annotation.addClass("is-selected");
    annotation.setAttribute("aria-selected", "true");
    const identity = identityFromElement(annotation);
    doc.querySelectorAll(".va-rail-item").forEach((item) => {
      const idMatches = identity.id && item.dataset.vaId === identity.id;
      const legacyMatches =
        !identity.id &&
        item.dataset.vaNote === identity.note &&
        item.dataset.vaText === identity.text;
      if (idMatches || legacyMatches) item.classList.add("is-selected");
    });
  }

  ensureSelectionDismissalHandlers(doc) {
    if (
      !doc ||
      typeof doc.addEventListener !== "function" ||
      this.selectionDismissalDocuments.has(doc)
    ) {
      return;
    }
    this.selectionDismissalDocuments.add(doc);
    this.registerDomEvent(doc, "click", (event) => {
      const target = event.target;
      const isAnnotationControl =
        target &&
        typeof target.closest === "function" &&
        target.closest(".va-annotation, .va-rail-item");
      if (!isAnnotationControl) this.clearRenderedSelection(doc);
    });
    this.registerDomEvent(doc, "keydown", (event) => {
      if (event.key === "Escape" || event.key === "Esc") {
        this.clearRenderedSelection(doc);
      }
    });
  }

  clearRenderedSelection(doc) {
    if (!doc || typeof doc.querySelectorAll !== "function") return;
    doc.querySelectorAll(".va-annotation.is-selected").forEach((node) => {
      node.classList.remove("is-selected");
      node.setAttribute("aria-selected", "false");
    });
    doc.querySelectorAll(".va-rail-item.is-selected").forEach((node) => {
      node.classList.remove("is-selected");
    });
  }

  showRenderedAnnotationMenu(event, sourcePath, identity, selectionDoc = null) {
    const menu = new Menu();
    menu.addItem((item) =>
      item
        .setTitle(this.t("actions.edit"))
        .setIcon("pencil")
        .onClick(() => this.editRenderedAnnotation(sourcePath, identity, selectionDoc))
    );
    menu.addItem((item) =>
      item
        .setTitle(this.t("actions.removeKeepText"))
        .setIcon("eraser")
        .onClick(() => this.removeRenderedAnnotation(sourcePath, identity))
    );
    menu.showAtMouseEvent(event);
  }

  async editRenderedAnnotation(sourcePath, identity, selectionDoc = null) {
    const file = this.app.vault.getAbstractFileByPath(sourcePath);
    if (!file) {
      new Notice(this.t("notices.fileNotFound"));
      return;
    }
    const source = await this.app.vault.read(file);
    const annotation = findAnnotationByIdentity(source, identity);
    if (!annotation) {
      new Notice(this.t("notices.annotationNotFound"));
      return;
    }

    new AnnotationModal(
      this.app,
      this,
      {
        editing: true,
        text: annotation.text.replace(/<\/?span\b[^>]*>/g, ""),
        note: annotation.note,
        color: annotation.color,
        placement: "auto"
      },
      async ({ note, color }) => {
        this.clearRenderedSelection(selectionDoc);
        let changed = false;
        await this.app.vault.process(file, (currentSource) => {
          const current = findAnnotationByIdentity(currentSource, identity);
          if (!current) return currentSource;
          const replacement = updateAnnotation(current, note, color);
          changed = true;
          return (
            currentSource.slice(0, current.start) + replacement + currentSource.slice(current.end)
          );
        });
        new Notice(
          this.t(changed ? "notices.updated" : "notices.annotationChanged")
        );
        return changed;
      }
    ).open();
  }

  async removeRenderedAnnotation(sourcePath, identity) {
    const file = this.app.vault.getAbstractFileByPath(sourcePath);
    if (!file) {
      new Notice(this.t("notices.fileNotFound"));
      return;
    }
    let changed = false;
    await this.app.vault.process(file, (source) => {
      const annotation = findAnnotationByIdentity(source, identity);
      if (!annotation) return source;
      changed = true;
      return source.slice(0, annotation.start) + annotation.text + source.slice(annotation.end);
    });
    new Notice(
      this.t(changed ? "notices.removed" : "notices.annotationChanged")
    );
  }
};
