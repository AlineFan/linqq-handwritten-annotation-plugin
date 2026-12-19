"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");

class Plugin {
  constructor(app) {
    this.app = app;
    this.commands = [];
    this.domEvents = [];
    this.editorExtensions = [];
  }
  async loadData() { return {}; }
  async saveData() {}
  addCommand(command) { this.commands.push(command); }
  addRibbonIcon() {}
  registerEvent() {}
  registerDomEvent(target, type, handler) {
    this.domEvents.push({ target, type, handler });
  }
  registerEditorExtension(extension) { this.editorExtensions.push(extension); }
  registerMarkdownPostProcessor() {}
  addSettingTab() {}
}

let openedModal;
class Modal {
  constructor(app) { this.app = app; }
  open() { openedModal = this; }
  close() {}
}
const notices = [];
class Notice {
  constructor(message) { notices.push(message); }
}
class Setting {}
class PluginSettingTab {
  constructor(app, plugin) {
    this.app = app;
    this.plugin = plugin;
  }
}
class MarkdownView {}
class Menu {}
const editorInfoField = {};

class WidgetType {}
const Decoration = {
  none: {},
  set(items) { return { items }; },
  widget(config) {
    return {
      range(position) { return { config, position }; }
    };
  }
};
const EditorView = {
  decorations: { from(field) { return field; } },
  domEventHandlers(handlers) { return handlers; }
};
const StateField = { define(spec) { return { spec }; } };

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "obsidian") {
    return {
      Plugin,
      Modal,
      Notice,
      Setting,
      PluginSettingTab,
      MarkdownView,
      Menu,
      editorInfoField
    };
  }
  if (request === "@codemirror/view") {
    return { Decoration, EditorView, WidgetType };
  }
  if (request === "@codemirror/state") {
    return { StateField };
  }
  if (request === "@codemirror/language") {
    return { ensureSyntaxTree: (state) => state.tree };
  }
  return originalLoad.call(this, request, parent, isMain);
};

async function run() {
  try {
    let interfaceLanguage = "en";
    global.window = {
      innerWidth: 1200,
      setTimeout() { return 1; },
      clearTimeout() {},
      requestAnimationFrame() {},
      localStorage: {
        getItem(key) {
          return key === "language" ? interfaceLanguage : null;
        }
      }
    };
    const PluginClass = require("../main.js");
    let editorMenu;
    const app = {
      workspace: {
        on(name, handler) {
          if (name === "editor-menu") editorMenu = handler;
          return {};
        },
        onLayoutReady() {},
        getActiveViewOfType() { return null; },
        getLeavesOfType() { return []; }
      }
    };
    const plugin = new PluginClass(app);
    await plugin.onload();
    assert.equal(plugin.commands.length, 3);
    assert.equal(plugin.editorExtensions.length, 1);
    assert.deepEqual(
      plugin.commands.map(({ name }) => name),
      [
        "Add a handwritten annotation to selected text",
        "Edit the annotation at the selection or cursor",
        "Remove the annotation at the selection or cursor (keep text)"
      ]
    );
    assert.equal(plugin.t("modal.addTitle"), "Add annotation");
    assert.equal(plugin.t("colors.green"), "Green");
    assert.equal(plugin.t("actions.edit"), "Edit");
    assert.equal(plugin.t("actions.remove"), "Delete");

    interfaceLanguage = "zh-CN";
    const chinesePlugin = new PluginClass(app);
    await chinesePlugin.onload();
    assert.deepEqual(
      chinesePlugin.commands.map(({ name }) => name),
      ["为所选文字添加手写批注", "编辑所选或光标处的批注", "删除所选或光标处的批注（保留正文）"]
    );
    assert.equal(chinesePlugin.t("modal.addTitle"), "添加批注");
    assert.equal(chinesePlugin.t("colors.green"), "绿色");
    assert.equal(chinesePlugin.t("actions.edit"), "编辑");
    assert.equal(chinesePlugin.t("actions.remove"), "删除");
    assert.equal(chinesePlugin.settings.annotationPosition, "auto");
    assert.equal(chinesePlugin.t("settings.left"), "全部靠左");
    assert.equal(chinesePlugin.t("settings.right"), "全部靠右");
    assert.equal(
      chinesePlugin.t("accessibility.target", { text: "测试正文" }),
      "批注对象：测试正文"
    );

    const containerRect = { left: 100, top: 200, right: 900, bottom: 260, width: 800, height: 60 };
    const firstLineMetrics = plugin.measureRenderedTarget(
      {
        getClientRects() {
          return [{ left: 180, top: 200, right: 300, bottom: 220, width: 120, height: 20 }];
        }
      },
      containerRect
    );
    assert.equal(firstLineMetrics.preferredSide, "top");
    assert.equal(firstLineMetrics.anchorRatio, 0.175);

    const finalLineMetrics = plugin.measureRenderedTarget(
      {
        getClientRects() {
          return [{ left: 620, top: 240, right: 780, bottom: 260, width: 160, height: 20 }];
        }
      },
      containerRect
    );
    assert.equal(finalLineMetrics.preferredSide, "bottom");
    assert.equal(finalLineMetrics.anchorRatio, 0.75);

    const stateFieldExtension = plugin.editorExtensions[0][0];
    const editor = {
      getSelection: () => "正文",
      getValue: () => "`正文`",
      getCursor: (side) => side === "from" ? 1 : 3,
      offsetToPos: (ch) => ({ ch }),
      posToOffset: (position) => position,
      cm: { state: {} }
    };
    for (const name of ["inline-code", "hmd-codeblock", "math_variable-2", "hmd-internal-link", "hmd-table-sep"]) {
      editor.cm.state.tree = { iterate({ enter }) { enter({ name, from: 1, to: 3 }); } };
      plugin.addAnnotation(editor);
      assert.equal(notices.pop(), plugin.t("notices.literalSelection"), name);
    }
    editor.getSelection = () => "`正文`";
    editor.getCursor = (side) => side === "from" ? 0 : 4;
    editor.cm.state.tree = { iterate({ enter }) { enter({ name: "inline-code", from: 1, to: 3 }); } };
    plugin.addAnnotation(editor);
    assert.deepEqual(notices, [], "wrapping a complete inline code span is safe");
    const original = "- 前文第一行  \n- 第二行\n  - [ ] 第三行\n\n---\n\n> 第四行\n> 第五行末尾";
    let value = original;
    let from = original.indexOf("第一行");
    let to = original.indexOf("末尾");
    const multi = {
      getValue: () => value,
      getSelection: () => value.slice(from, to),
      getCursor: (side) => ({ ch: side === "from" ? from : to }),
      posToOffset: (position) => position.ch,
      offsetToPos: (ch) => ({ ch }),
      setSelection(start, end) { from = start.ch; to = end.ch; },
      setValue(source) { value = source; },
      replaceRange(text, start, end) { value = value.slice(0, start.ch) + text + value.slice(end.ch); }
    };
    openedModal = null;
    plugin.addAnnotation(multi);
    assert.ok(openedModal, "a selection across list items should open one modal");
    openedModal.onSubmit({ note: "共同批注", color: "blue" });
    assert.equal(value.match(/共同批注/g).length, 1);
    assert.equal(value.match(/<span /g).length, 5);
    assert.match(value, /^- 前文<span /);
    assert.match(value, /<\/span>  \n- <span /);
    assert.match(value, /\n  - \[ \] <span /);
    assert.match(value, /\n\n---\n\n> <span /);
    assert.match(value, /<\/span>末尾$/);
    const rails = stateFieldExtension.spec.create({
      doc: {
        toString: () => value,
        lineAt: () => ({ from: 0, to: value.indexOf("\n") })
      },
      field() {}
    });
    assert.equal(rails.items.length, 1);
    assert.equal(rails.items[0].config.widget.placement, "top");
    const parentOnly = value;
    // A Live Preview widget holds the selected text, not CodeMirror's cursor.
    const node = {
      nodeType: 3,
      nodeValue: "第三行",
      parentElement: { closest() { return {}; } },
      ownerDocument: {
        createRange: () => ({ selectNodeContents() {}, setEnd() {}, toString: () => "" })
      }
    };
    const dom = {
      rangeCount: 1,
      getRangeAt: () => ({ startContainer: node, startOffset: 0, endContainer: node, endOffset: 2 })
    };
    multi.cm = {
      dom: { ownerDocument: { getSelection: () => dom } },
      contentDOM: { contains: () => true },
      posAtDOM: () => value.lastIndexOf("<span", value.indexOf("第三行"))
    };
    from = to = 0;
    const actions = new Map();
    editorMenu({
      addItem(configure) {
        configure({
          setTitle(title) { this.title = title; return this; },
          setIcon() { return this; },
          onClick(callback) { actions.set(this.title, callback); }
        });
      }
    }, multi);
    dom.rangeCount = 0;
    actions.get(chinesePlugin.t("actions.add"))();
    assert.equal(openedModal.state.text, "第三");
    openedModal.onSubmit({ note: "局部", color: "red" });
    assert.match(value, /data-va-note="局部"[^>]*>第三<\/span>行/);
    value = parentOnly;
    delete multi.cm;
    from = value.indexOf("第三行");
    to = from + 2;
    assert.equal(plugin.commands[0].editorCheckCallback(true, multi), true);
    plugin.addAnnotation(multi);
    openedModal.onSubmit({ note: "子批注", color: "red" });
    const nested = value;
    const nestedRails = stateFieldExtension.spec.create({
      doc: {
        toString: () => nested,
        lineAt(pos) {
          const end = nested.indexOf("\n", pos);
          return { from: nested.lastIndexOf("\n", pos - 1) + 1, to: end < 0 ? nested.length : end };
        }
      },
      field() {}
    });
    const listEnd = nested.indexOf("\n\n");
    assert.ok(nestedRails.items.every(({ position }) => position === 0 || position === listEnd));
    assert.equal(nestedRails.items.flatMap(({ config }) => config.widget.annotations).length, 2);
    from = to = value.indexOf("第一行");
    plugin.editAnnotation(multi, plugin.getActiveAnnotation(multi));
    openedModal.onSubmit({ note: "父级更新", color: "purple" });
    assert.ok(value.includes('data-va-note="子批注"'));
    assert.equal(value.match(/va-color-purple/g).length, 5);
    value = nested;
    from = to = value.indexOf("第三");
    const child = plugin.getActiveAnnotation(multi);
    assert.equal(child.note, "子批注");
    plugin.removeAnnotation(multi, child);
    assert.equal(value, parentOnly);
    value = nested;
    from = to = value.indexOf("第一行");
    plugin.removeAnnotation(multi, plugin.getActiveAnnotation(multi));
    assert.ok(value.includes('data-va-note="子批注"'));
    from = to = value.indexOf("第三");
    plugin.removeAnnotation(multi, plugin.getActiveAnnotation(multi));
    assert.equal(value, original);
    value = parentOnly;
    from = to = value.indexOf("第三行");
    const group = plugin.getActiveAnnotation(multi);
    assert.equal(group.note, "共同批注");
    plugin.editAnnotation(multi, group);
    openedModal.onSubmit({ note: "已更新", color: "green" });
    assert.equal(value.match(/va-color-green/g).length, 5);
    from = to = value.indexOf("第五行");
    assert.equal(plugin.getActiveAnnotation(multi).note, "已更新");
    plugin.removeAnnotation(multi, plugin.getActiveAnnotation(multi));
    assert.equal(value, original);
    notices.length = 0;
    const annotatedSource =
      '<span class="va-annotation va-color-blue va-place-auto" data-va-note="测试" data-va-id="va-test">正文</span>';
    const singleDecorations = stateFieldExtension.spec.create({
        doc: {
          toString() { return annotatedSource; },
          lineAt() { return { from: 0, to: annotatedSource.length }; }
        },
        field() { return { file: { path: "test.md" } }; }
      });
    assert.equal(singleDecorations.items.length, 1);
    const pastedSource = annotatedSource.replace("测试", "A&#124;B&#10;&#10;C");
    const pastedDecorations = stateFieldExtension.spec.create({
      doc: {
        toString() { return pastedSource; },
        lineAt() { return { from: 0, to: pastedSource.length }; }
      },
      field() {}
    });
    assert.equal(pastedDecorations.items[0].config.widget.annotations[0].note, "A|B\n\nC");

    const early =
      '<span class="va-annotation va-color-blue va-place-auto" data-va-note="前部" data-va-id="va-early">开头</span>';
    const late =
      '<span class="va-annotation va-color-green va-place-auto" data-va-note="后部" data-va-id="va-late">除这一梯</span>';
    const splitSource = `${early} 中间正文用于拉开位置 ${late}度。`;
    const splitDecorations = stateFieldExtension.spec.create({
      doc: {
        toString() { return splitSource; },
        lineAt() { return { from: 0, to: splitSource.length }; }
      },
      field() { return { file: { path: "test.md" } }; }
    });
    assert.equal(splitDecorations.items.length, 2);
    assert.equal(splitDecorations.items[0].position, 0);
    assert.equal(splitDecorations.items[0].config.widget.placement, "top");
    assert.equal(splitDecorations.items[0].config.widget.annotations[0].id, "va-early");
    assert.equal(splitDecorations.items[1].position, splitSource.length);
    assert.equal(splitDecorations.items[1].config.widget.placement, "bottom");
    assert.equal(splitDecorations.items[1].config.widget.annotations[0].id, "va-late");

    const firstLineOne =
      '<span class="va-annotation va-color-amber va-place-auto" data-va-note="注释1" data-va-id="va-first-1">The plugin places handwritten labels in</span>';
    const firstLineTwo =
      '<span class="va-annotation va-color-blue va-place-auto" data-va-note="注释2" data-va-id="va-first-2">dedicated layout rails above and</span>';
    const sameFirstLineSource =
      `${firstLineOne} ${firstLineTwo} below a paragraph with enough trailing text to wrap across several visual lines.`;
    const sameFirstLineDecorations = stateFieldExtension.spec.create({
      doc: {
        toString() { return sameFirstLineSource; },
        lineAt() { return { from: 0, to: sameFirstLineSource.length }; }
      },
      field() { return { file: { path: "test.md" } }; }
    });
    assert.equal(sameFirstLineDecorations.items.length, 1);
    assert.equal(sameFirstLineDecorations.items[0].config.widget.placement, "top");
    assert.deepEqual(
      sameFirstLineDecorations.items[0].config.widget.annotations.map(({ id }) => id),
      ["va-first-1", "va-first-2"]
    );

    const finalLineTarget =
      '<span class="va-annotation va-color-blue va-place-auto" data-va-note="末行" data-va-id="va-final-line">或者目标文本需要跨越多行显示时也是如此。</span>';
    const finalLineSource =
      `该插件会在段落上下方添加手写标签。这里有足够长的前置正文用于形成多行显示，${finalLineTarget}`;
    const finalLineDecorations = stateFieldExtension.spec.create({
      doc: {
        toString() { return finalLineSource; },
        lineAt() { return { from: 0, to: finalLineSource.length }; }
      },
      field() { return { file: { path: "test.md" } }; }
    });
    assert.equal(finalLineDecorations.items.length, 1);
    assert.equal(finalLineDecorations.items[0].config.widget.placement, "bottom");
    assert.equal(
      finalLineDecorations.items[0].config.widget.annotations[0].id,
      "va-final-line"
    );

    const positionedStyles = new Map();
    const target = {
      isConnected: true,
      getClientRects() { return [{ left: 680, width: 80 }]; },
      getBoundingClientRect() { return { left: 680, width: 80 }; }
    };
    const positionedItem = {
      dataset: { vaAnchorRatio: "0.5", vaId: "va-late" },
      _vaTargetElement: target,
      style: {
        setProperty(name, value) { positionedStyles.set(name, value); }
      },
      querySelector(selector) {
        return selector === ".va-rail-note"
          ? { getBoundingClientRect() { return { width: 100 }; } }
          : null;
      },
      getBoundingClientRect() { return { left: 100, width: 800, height: 68 }; }
    };
    const positionedRail = {
      isConnected: true,
      dataset: { vaPlacement: "top" },
      style: {},
      getBoundingClientRect() { return { left: 100, top: 0, width: 800, height: 72 }; },
      querySelectorAll(selector) {
        return selector === ".va-rail-item" ? [positionedItem] : [];
      }
    };
    plugin.layoutAnnotationRail(positionedRail);
    assert.equal(positionedStyles.get("--va-marker-x"), "620px");
    assert.equal(positionedStyles.get("--va-arrow-shift"), "0px");
    assert.equal(positionedStyles.get("--va-arrow-length"), "38px");
    assert.equal(positionedStyles.has("--va-arrow-x"), false);
    assert.equal(positionedStyles.has("--va-label-x"), false);
    assert.equal(positionedStyles.get("--va-lane-y"), "0px");
    assert.equal(positionedRail.style.height, "72px");
    assert.equal(positionedRail.style.minHeight, "72px");

    const leftStyles = new Map();
    const leftTarget = {
      isConnected: true,
      getClientRects() { return [{ left: 180, width: 80 }]; },
      getBoundingClientRect() { return { left: 180, width: 80 }; }
    };
    const leftItem = {
      dataset: { vaAnchorRatio: "0.15", vaId: "va-early" },
      _vaTargetElement: leftTarget,
      style: { setProperty(name, value) { leftStyles.set(name, value); } },
      querySelector(selector) {
        return selector === ".va-rail-note"
          ? { getBoundingClientRect() { return { width: 100 }; } }
          : null;
      },
      getBoundingClientRect() { return { left: 100, width: 800, height: 68 }; }
    };
    positionedRail.querySelectorAll = (selector) =>
      selector === ".va-rail-item" ? [leftItem, positionedItem] : [];
    plugin.layoutAnnotationRail(positionedRail);
    assert.equal(leftItem.dataset.vaLane, "0");
    assert.equal(positionedItem.dataset.vaLane, "0");
    assert.equal(positionedRail.style.height, "72px");

    leftTarget.getClientRects = () => [{ left: 680, width: 80 }];
    plugin.layoutAnnotationRail(positionedRail);
    assert.deepEqual(
      [leftItem.dataset.vaLane, positionedItem.dataset.vaLane].sort(),
      ["0", "1"]
    );
    assert.equal(positionedRail.style.height, "144px");
    assert.equal(leftStyles.get("--va-arrow-length"), "38px");
    assert.equal(positionedStyles.get("--va-arrow-length"), "110px");

    positionedRail.dataset.vaPlacement = "bottom";
    plugin.layoutAnnotationRail(positionedRail);
    assert.equal(leftStyles.get("--va-arrow-length"), "38px");
    assert.equal(positionedStyles.get("--va-arrow-length"), "110px");
    assert.equal(positionedStyles.get("--va-lane-y"), "72px");
    leftItem.getBoundingClientRect = () => ({ left: 100, width: 800, height: 188 });
    for (let i = 0; i < 3; i++) {
      plugin.layoutAnnotationRail(positionedRail);
      assert.equal(positionedRail.style.height, "384px");
      assert.equal(positionedStyles.get("--va-arrow-length"), "230px");
    }
    positionedRail.dataset.vaPlacement = "top";
    plugin.layoutAnnotationRail(positionedRail);
    assert.equal(positionedStyles.get("--va-lane-y"), "120px");
    positionedRail.dataset.vaPlacement = "bottom";

    target.getClientRects = () => [
      { left: 180, width: 80 },
      { left: 680, width: 80 }
    ];
    positionedRail.querySelectorAll = (selector) =>
      selector === ".va-rail-item" ? [positionedItem] : [];
    plugin.layoutAnnotationRail(positionedRail);
    assert.equal(positionedStyles.get("--va-marker-x"), "620px");
    assert.equal(positionedStyles.get("--va-arrow-shift"), "0px");

    positionedRail.dataset.vaPlacement = "top";
    target.getClientRects = () => [{ left: 860, width: 80 }];
    positionedItem.querySelector = (selector) =>
      selector === ".va-rail-note"
        ? { getBoundingClientRect() { return { width: 300 }; } }
        : null;
    positionedRail.querySelectorAll = (selector) =>
      selector === ".va-rail-item" ? [positionedItem] : [];
    plugin.layoutAnnotationRail(positionedRail);
    assert.equal(positionedStyles.get("--va-marker-x"), "640px");
    assert.equal(positionedStyles.get("--va-arrow-shift"), "160px");

    const controls = {};
    const nativeButton = { style: {} };
    const style = { position: "static" };
    const styleChecks = [];
    const unstyledRail = {
      ...positionedRail,
      ownerDocument: {
        defaultView: {
          getComputedStyle: () => style,
          setTimeout: (callback) => styleChecks.push(callback)
        }
      },
      querySelectorAll(selector) {
        if (selector === ".va-rail-actions") return [controls];
        if (selector === ".va-rail-note") return [nativeButton];
        return [];
      }
    };
    plugin.layoutAnnotationRail(unstyledRail);
    plugin.layoutAnnotationRail(unstyledRail);
    assert.equal(controls.hidden, true);
    assert.equal(nativeButton.style.whiteSpace, "pre-wrap");
    assert.equal(styleChecks.length, 1);
    style.position = "relative";
    styleChecks.shift()();
    assert.deepEqual(notices, [], "a delayed stylesheet should not trigger a warning");
    assert.equal(controls.hidden, false);
    assert.equal(nativeButton.style.whiteSpace, "");
    style.position = "static";
    plugin.layoutAnnotationRail(unstyledRail);
    styleChecks.shift()();
    assert.deepEqual(notices, [plugin.t("notices.missingStyles")]);

    // Separate paragraphs share one side column, even when their notes are taller.
    const sideRows = [100, 130].map((top) => {
      const values = {};
      const style = { setProperty(key, value) { values[key] = value; } };
      return {
        values, style,
        getBoundingClientRect: () => ({ top, left: 250, width: 500 }),
        querySelectorAll: () => [{
          style, getBoundingClientRect: () => ({ height: 80 }),
          _vaTargetElement: { getClientRects: () => [{ top }] }
        }]
      };
    });
    const pane = {
      isConnected: true, clientWidth: 1000,
      ownerDocument: { defaultView: {
        requestAnimationFrame(run) { run(); },
        getComputedStyle: () => ({ paddingLeft: "250px", paddingRight: "250px" })
      } },
      getBoundingClientRect: () => ({ left: 0 }),
      querySelector: () => ({ getBoundingClientRect: () => ({ left: 250, right: 750 }) }),
      querySelectorAll: () => sideRows
    };
    for (const side of ["left", "right"]) {
      plugin.settings.annotationPosition = side;
      plugin.scheduleMarginLayout({ closest: () => pane });
      assert.equal(sideRows[0].values["--va-margin-y"], "0px");
      assert.equal(sideRows[1].values["--va-margin-y"], "60px");
      assert.equal(sideRows[0].values["--va-margin-x"], side === "left" ? "-242px" : "508px");
    }
    plugin.settings.annotationPosition = "auto";

    const scheduledFrames = [];
    const insertedRails = [];
    const readingView = {
      requestAnimationFrame(callback) {
        scheduledFrames.push(callback);
      }
    };
    const readingContainer = {
      isConnected: false,
      children: [],
      ownerDocument: { defaultView: readingView },
      getBoundingClientRect() {
        return { left: 100, top: 200, right: 900, bottom: 240, width: 800, height: 40 };
      },
      prepend(rail) {
        insertedRails.push(["top", rail]);
      },
      append(rail) {
        insertedRails.push(["bottom", rail]);
      }
    };
    const readingAnnotation = {
      textContent: "正文",
      classList: {
        contains(value) {
          return value === "va-color-blue" || value === "va-place-auto";
        }
      },
      getAttribute(name) {
        return {
          "data-va-id": "va-reading-test",
          "data-va-note": "阅读批注"
        }[name] || "";
      }
    };
    plugin.measureRenderedTarget = () => ({
      anchorRatio: 0.4,
      preferredSide: "top"
    });
    plugin.createAnnotationRail = (annotations, sourcePath, doc, mode, placement) => ({
      annotations,
      sourcePath,
      doc,
      mode,
      placement
    });
    plugin.scheduleRenderedAnnotationRails(
      readingContainer,
      [readingAnnotation],
      "reading.md"
    );
    assert.equal(scheduledFrames.length, 1);
    scheduledFrames.shift()();
    assert.equal(insertedRails.length, 0);
    assert.equal(
      scheduledFrames.length,
      1,
      "detached reading containers should be retried instead of abandoned"
    );
    readingContainer.isConnected = true;
    scheduledFrames.shift()();
    assert.equal(insertedRails.length, 1);
    assert.equal(insertedRails[0][0], "top");
    assert.equal(insertedRails[0][1].annotations[0].note, "阅读批注");
    assert.equal(insertedRails[0][1].mode, "reading");

    assert.deepEqual(
      plugin.commands.map((command) => command.id),
      [
        "add-visual-annotation",
        "edit-visual-annotation",
        "remove-visual-annotation"
      ]
    );

    const removed = [];
    const aria = [];
    const annotationNode = {
      classList: { remove(value) { removed.push(`annotation:${value}`); } },
      setAttribute(name, value) { aria.push([name, value]); }
    };
    const railNode = {
      classList: { remove(value) { removed.push(`rail:${value}`); } }
    };
    plugin.clearRenderedSelection({
      querySelectorAll(selector) {
        if (selector === ".va-annotation.is-selected") return [annotationNode];
        if (selector === ".va-rail-item.is-selected") return [railNode];
        return [];
      }
    });
    assert.deepEqual(removed, ["annotation:is-selected", "rail:is-selected"]);
    assert.deepEqual(aria, [["aria-selected", "false"]]);

    let dismissalCount = 0;
    const dismissalDoc = {
      addEventListener() {},
      querySelectorAll(selector) {
        if (
          selector === ".va-annotation.is-selected" ||
          selector === ".va-rail-item.is-selected"
        ) {
          return [
            {
              classList: {
                remove() {
                  dismissalCount += 1;
                }
              },
              setAttribute() {}
            }
          ];
        }
        return [];
      }
    };
    plugin.ensureSelectionDismissalHandlers(dismissalDoc);
    plugin.ensureSelectionDismissalHandlers(dismissalDoc);
    const dismissalEvents = plugin.domEvents.filter(({ target }) => target === dismissalDoc);
    assert.deepEqual(
      dismissalEvents.map(({ type }) => type),
      ["click", "keydown"],
      "each document should receive one dismissal handler pair"
    );

    const clickDismissal = dismissalEvents.find(({ type }) => type === "click").handler;
    const keyDismissal = dismissalEvents.find(({ type }) => type === "keydown").handler;
    clickDismissal({
      target: {
        closest(selector) {
          assert.equal(selector, ".va-annotation, .va-rail-item");
          return {};
        }
      }
    });
    assert.equal(dismissalCount, 0, "annotation controls should keep the selection open");

    clickDismissal({ target: { closest() { return null; } } });
    assert.equal(dismissalCount, 2, "clicking outside should clear target and rail selection");

    keyDismissal({ key: "Enter" });
    assert.equal(dismissalCount, 2, "unrelated keys should keep the selection open");
    keyDismissal({ key: "Escape" });
    assert.equal(dismissalCount, 4, "Escape should clear target and rail selection");

    console.log("PASS bundled plugin runtime load test");
  } finally {
    delete global.window;
    Module._load = originalLoad;
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
