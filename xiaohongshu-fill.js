(() => {
  "use strict";

  const automatic = typeof contentWorkflowsAuto === "undefined" ? null : contentWorkflowsAuto;
  const atCreator = location.origin === "https://creator.xiaohongshu.com";
  const onPublishPage = () => atCreator && location.pathname === "/publish/publish" &&
    new URLSearchParams(location.search).get("target") === "image";
  if (!onPublishPage()) {
    if (automatic) automatic.finish(false, "请在 Safari 小红书上传图文页重试。");
    else alert("请在小红书创作服务平台打开「上传图文」页面，再使用此书签。");
    return;
  }
  const id = "content-workflows-xhs-paste";
  const old = document.getElementById(id);
  if (!automatic && old?.dataset.version === "topics-2") { old.dispatchEvent(new Event("focus-draft")); return; }
  old?.remove();
  const host = document.createElement("div");
  host.id = id;
  host.dataset.version = "topics-2";
  host.style.cssText = "all:initial;position:fixed;bottom:70px;right:24px;z-index:2147483000";
  const shadow = host.attachShadow({mode:"closed"});
  const panel = document.createElement("section");
  panel.style.cssText = "background:white;color:#222;padding:14px;border:1px solid #bbb;border-radius:10px;font:14px -apple-system,sans-serif;max-width:310px;";
  const status = document.createElement("p");
  status.style.margin = "0 0 8px";
  status.setAttribute("role", "status");
  const pasteBox = document.createElement("textarea");
  pasteBox.rows = 1;
  pasteBox.placeholder = "在这里按 ⌘V 填稿";
  pasteBox.setAttribute("aria-label", pasteBox.placeholder);
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "关闭填稿";
  panel.append(status, pasteBox, close);
  shadow.append(panel);
  const show = message => { status.textContent = message; };
  let busy = false;
  const topicNotes = [];
  const topicWarnings = [];
  close.onclick = () => { if (!busy) host.remove(); };
  host.addEventListener("focus-draft", () => {
    if (busy) return;
    pasteBox.hidden = false;
    pasteBox.focus();
  });
  function awaitControl(read, message) {
    return new Promise((resolve, reject) => {
      const check = () => {
        const result = read();
        if (result) {
          clearTimeout(timeout);
          clearInterval(interval);
          resolve(result);
        }
      };
      const timeout = setTimeout(() => {
        clearInterval(interval);
        reject(new Error(message));
      }, 60000);
      const interval = setInterval(check, 150);
      check();
    });
  }

  const previews = () => document.querySelectorAll(".img-preview-area .pr").length;
  const visible = (element) => element.getClientRects().length > 0;
  const titleField = () => [...document.querySelectorAll(".title-container input, .d-input input[placeholder*='标题']")].find(visible);
  const bodyField = () => [...document.querySelectorAll(
    ".edit-container [contenteditable='true'], .tiptap[contenteditable='true'], .ql-editor[contenteditable='true']"
  )].find(visible);

  function imageInput(first) {
    const selector = first ? "input.upload-input[type=file]:not(:disabled)"
      : ".img-list .top input[type=file][multiple]:not(:disabled)";
    const controls = [...document.querySelectorAll(selector)].filter(el =>
      /image\/|\.(png|jpe?g)\b/i.test(el.accept) && el.parentElement.getClientRects().length);
    return controls.length === 1 ? controls[0] : null;
  }

  function splitTopics(text) {
    // A trailing run of hashtags is the distribution tool's suggested topics.
    // A hashtag inside a sentence stays part of the author's body text.
    const match = /(?:^|\s)((?:#[^\s#，。！？、,!?]+(?:\s+|$))+)$/.exec(text.trimEnd());
    if (!match) return { body: text, tags: [] };
    const tags = [...new Set(match[1].trim().split(/\s+/).map(t => t.slice(1)))];
    return { body: text.slice(0, match.index).trimEnd(), tags };
  }

  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const topicAnchors = editor => [...editor.querySelectorAll("a[data-topic]")];
  function topicName(anchor) {
    try { return JSON.parse(anchor.dataset.topic).name; } catch { return null; }
  }

  // Only offer the brand creation row after the full existing-topic search.
  function shopTopic(tag, options, finished) {
    const existing = options.find(option => !option.create && option.name === tag);
    if (existing || !finished || tag !== "STATIQ") return existing;
    return options.find(option => option.create && option.name === tag);
  }

  function topicOptions() {
    return [...document.querySelectorAll("#creator-editor-topic-container .item")]
      .filter(visible)
      .map(item => ({item, name: item.querySelector(".name")?.textContent.trim().replace(/^#\s*/, ""),
        metrics: item.innerText, create: /新建话题|创建话题|create (?:a |new )?(?:topic|hashtag)/i.test(item.innerText)}))
      .filter(option => option.name || option.create);
  }

  // The menu can be mounted outside the editor. Check now and on DOM updates.
  function waitForTopic(read, milliseconds) {
    return new Promise((resolve, reject) => {
      const observer = new MutationObserver(check);
      const timeout = setTimeout(() => check(true), milliseconds);
      const interval = setInterval(check, 180);
      observer.observe(document.body, {subtree: true, childList: true, characterData: true, attributes: true});
      function check(expired) {
        try {
          const result = read();
          if (!result && expired !== true) return;
          resolve(result);
        } catch (error) {
          reject(error);
        }
        clearTimeout(timeout);
        clearInterval(interval);
        observer.disconnect();
      }
      check();
    });
  }

  // Remove only the query we just typed, never existing topics or other edits.
  function clearQuery(editor, query) {
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    let tail;
    while (walker.nextNode()) if (walker.currentNode.length) tail = walker.currentNode;
    if (!tail || tail.parentElement.closest("a") || !tail.data.endsWith(query)) return false;
    const range = document.createRange();
    range.setStart(tail, tail.length - query.length);
    range.setEnd(tail, tail.length);
    editor.focus();
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return document.execCommand("delete");
  }

  const choices = document.createElement("div");
  panel.append(choices);
  function offerChoices(editor, tag, names) {
    const group = document.createElement("div");
    const label = document.createElement("p");
    label.textContent = "替换 #" + tag;
    group.append(label);
    const tryName = async name => {
      if (busy || editor !== bodyField()) return;
      busy = true;
      close.disabled = true;
      try {
        if (await fillTopics(editor, [name], false)) group.remove();
      } catch (error) { show(error.message); }
      finally { busy = false; close.disabled = false; }
    };
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "重试原话题";
    retry.onclick = () => tryName(tag);
    group.append(retry);
    for (const name of names) {
      const option = document.createElement("button");
      option.type = "button";
      option.textContent = "#" + name;
      option.onclick = () => tryName(name);
      group.append(option);
    }
    const skip = document.createElement("button");
    skip.type = "button";
    skip.textContent = "跳过";
    skip.onclick = () => group.remove();
    group.append(skip);
    choices.append(group);
  }

  async function fillTopics(editor, tags, offer = true) {
    const missing = [];
    const confirmed = [];
    for (const tag of tags) {
      if (!onPublishPage() || editor !== bodyField()) throw new Error("编辑页已切换，请核对当前笔记。");
      const query = "#" + tag;
      const matcher = typeof topicMatching === "undefined" ? null : topicMatching;
      const exact = automatic?.draft?.exactTopics === true;
      const search = exact ? tag : matcher ? matcher.searchName(tag) : tag.replace(/[A-ZＡ-Ｚ]/g, letter => letter.toLowerCase());
      const anchors = topicAnchors(editor);
      if (anchors.some(a => topicName(a) === tag)) {
        if (matcher) topicNotes.push(matcher.metricNote(tag, {name: tag}));
        continue;
      }
      editor.focus();
      const selection = document.getSelection();
      const lastBlock = editor.lastElementChild;
      selection.selectAllChildren(lastBlock?.matches("p,div") ? lastBlock : editor);
      selection.collapseToEnd();
      if (exact && tag === tags[0]) {
        // Start a real paragraph in the rich-text editor, not a trailing space.
        if (!lastBlock || lastBlock.textContent.trim()) {
          document.execCommand("insertParagraph", false);
          await delay(60);
          if (editor !== bodyField() || !onPublishPage() || !editor.lastElementChild ||
              editor.lastElementChild === lastBlock || editor.lastElementChild.textContent.trim()) {
            throw new Error("未能为话题另起一行，请在编辑页核对。");
          }
        }
        selection.selectAllChildren(editor.lastElementChild);
        selection.collapseToStart();
      } else if (!/\s$/.test(editor.textContent) && editor.textContent) document.execCommand("insertText", false, " ");
      if (!document.execCommand("insertText", false, "#")) throw new Error("请点编辑器的「话题」手动选择。");
      await delay(16);
      const checkEditor = () => {
        if (editor !== bodyField() || !onPublishPage()) throw new Error("编辑页已切换，请核对当前笔记。");
        const limit = matcher?.limitNotice(document, visible);
        if (limit) throw new Error("小红书话题数量受限 · " + limit);
      };
      checkEditor();
      const priorNames = topicOptions().map(option => option.name);
      if (!document.execCommand("insertText", false, search)) {
        clearQuery(editor, "#");
        throw new Error("未能输入搜索词，请点「话题」手动选择。");
      }
      show("正在查找 " + query);
      let alternatives = [];
      let createSeen = false;
      let selected = null;
      let activeQuery = "#" + search;
      const confirmedInEditor = () => {
        checkEditor();
        const current = topicAnchors(editor);
        if (current.length === anchors.length) return false;
        if (current.length !== anchors.length + 1 || topicName(current.at(-1)) !== (selected?.name ?? tag)) {
          throw new Error("话题已有变化，已暂停，请核对编辑器中实际选中的话题。");
        }
        return true;
      };
      let timing = {};
      async function findMatch(before) {
        const since = Date.now();
        timing = {previousSignature: timing.signature};
        // A completed empty search must wake the loop immediately. A falsy
        // callback alone would keep the observer waiting the full four seconds.
        const empty = Symbol("empty");
        const match = await waitForTopic(() => {
          if (confirmedInEditor()) return true;
          if (!editor.textContent.endsWith(activeQuery)) throw new Error("正文已变化，已暂停添加话题。");
          const options = topicOptions();
          const names = options.filter(option => !option.create).map(option => option.name);
          if (JSON.stringify(names) !== JSON.stringify(before)) alternatives = [...new Set(names)].slice(0, 5);
          createSeen ||= matcher ? matcher.offersCreation(tag, options) : options.some(option => option.create &&
            (!option.name || option.name.toLowerCase() === tag.toLowerCase()));
          if (exact) {
            selected = shopTopic(tag, options, false);
            return selected?.item;
          }
          if (!matcher) return options.find(option => !option.create && option.name === tag)?.item;
          const reserved = anchors.map(topicName).concat(tags.filter(name => name !== tag));
          const result = matcher.xhsSearch(timing, tag, activeQuery, options, reserved, Date.now() - since);
          if (!result) return false;
          selected = result.choice;
          return selected ? selected.item : empty;
        }, matcher ? matcher.xhsSearchDeadline : (offer ? 800 : 4800));
        return match === empty ? null : match;
      }
      let match = await findMatch(priorNames);
      let creating = false;
      if (!match && exact && tag === "STATIQ") {
        checkEditor();
        if (!editor.textContent.endsWith(query)) throw new Error("正文已变化，请核对品牌话题。");
        selected = shopTopic(tag, topicOptions(), true);
        match = selected?.item;
        creating = !!selected?.create;
        if (creating) show("正在新建 " + query);
      }
      while (!match && !exact) {
        const nextQuery = matcher ? matcher.nextQuery(tag, activeQuery) : (activeQuery !== query ? tag : null);
        if (!nextQuery) break;
        const next = "#" + nextQuery;
        if (!clearQuery(editor, activeQuery) || !document.execCommand("insertText", false, "#")) {
          throw new Error("请在 Safari 核对话题搜索词。");
        }
        await delay(16);
        checkEditor();
        if (!editor.textContent.endsWith("#") || !document.execCommand("insertText", false, nextQuery)) {
          throw new Error("请在 Safari 核对话题搜索词。");
        }
        activeQuery = next;
        match = await findMatch([]);
      }
      if (match) {
        if (match !== true) {
          match.click();
          if (!await waitForTopic(confirmedInEditor, 4800)) {
            throw new Error("已点选 " + query + "，网页还未确认，请核对编辑器中的话题。");
          }
        }
        if (creating) topicNotes.push("已选择新建 " + query + "，编辑器已确认关联。");
        const note = !exact && selected && matcher.receipt(tag, selected, "#", activeQuery);
        if (note) topicNotes.push(note);
        if (matcher) topicNotes.push(matcher.metricNote(tag, creating || !selected ? {name: tag} : selected));
        confirmed.push("#" + (selected?.name ?? tag));
      } else if (exact) {
        checkEditor();
        if (!editor.textContent.endsWith(query) || !document.execCommand("insertText", false, " ") ||
            !editor.textContent.trimEnd().endsWith(query)) {
          throw new Error("请核对正文末尾 " + query);
        }
        topicNotes.push(query + " 未找到同名话题，已保留原文，请手动核对。");
      } else {
        if (!clearQuery(editor, activeQuery)) throw new Error("未确认话题，请核对正文末尾的搜索词。");
        const warning = matcher ? matcher.skipped(tag, createSeen ? [{create:true}] : []) :
            query + (createSeen ? "（原词仅可新建，未找到可用的已有推荐）" : "（未找到同名或可用的已有推荐）");
        missing.push(warning);
        if (automatic) topicWarnings.push(warning);
        else if (offer) offerChoices(editor, tag, alternatives);
      }
    }
    editor.blur();
    const done = confirmed.length ? "已关联 " + confirmed.join("、") + "。" : "";
    show(done + (missing.length ? "已跳过 " + missing.join("、") + "。" : "请核对后手动发布。"));
    return !missing.length;
  }

  async function fillProject(draft) {
    if (draft?.format !== "content-workflows.xhs.v1" ||
        !(draft.images || [draft.order,draft.display]).length || ![draft.title, draft.body, ...(draft.images || [draft.order,draft.display])].every(v => typeof v === "string" && v.trim())) {
      throw new Error("请先在Studio中点「复制图文」。");
    }
    const {body, tags} = splitTopics(draft.body.trim().replace(/\r\n/g, "\n"));
    const text = {title: draft.title.trim(), body};
    const images = (draft.images || [draft.order,draft.display]).map((image,index) => {
      const name = "image-"+(index+1);
      const str = atob(image);
      if (!str.startsWith("\x89PNG\r\n\x1a\n")) throw new Error("发布图不是有效的 PNG。");
      const bytes = Uint8Array.from(str, c => c.charCodeAt(0));
      return new File([bytes], name + ".png", {type:"image/png"});
    });
    const start = previews();
    if (!onPublishPage() || start > 1 || titleField()?.value.trim() || bodyField()?.innerText.trim()) {
      throw new Error("当前笔记已有内容，请在新的上传图文页填稿。");
    }
    if (automatic && start > 0) throw new Error("此编辑页已有图片，请先核对，或关闭标签页后重试。");
    if (start === 1 && !confirm("请核对现有第 1 张是本篇首图。保留这张图并继续填入后续图片和文案？")) {
      throw new Error("已保留当前笔记。");
    }
    for (let index = start; index < images.length; index++) {
      const image = images[index];
      const input = await awaitControl(() => imageInput(index === 0), "找不到图文上传位置，请检查当前页。");
      if (!onPublishPage() || previews() !== index) throw new Error("页面内容已变化，请检查编辑页。");
      const transfer = new DataTransfer();
      transfer.items.add(image);
      input.value = "";
      input.files = transfer.files;
      show(`上传图片 ${index + 1} / ${images.length}`);
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await awaitControl(() => onPublishPage() && previews() === index + 1,
        `未确认第 ${index + 1} 张图的预览，请检查编辑页。`);
    }

    const fields = await awaitControl(() => onPublishPage() && titleField() && bodyField() &&
      { title: titleField(), body: bodyField() }, "图片已带入，但找不到标题或正文输入框。");
    if (fields.title.value.trim() || fields.body.innerText.trim()) {
      throw new Error("编辑页已有文案，请先核对内容。");
    }
    if (fields.title.maxLength > 0 && text.title.length > fields.title.maxLength) {
      throw new Error("标题超过网页输入限制，请在编辑页填写。");
    }

    fields.title.value = text.title;
    fields.title.dispatchEvent(new InputEvent("input", { bubbles: true, data: text.title }));
    fields.body.focus();
    const selection = document.getSelection();
    const range = document.createRange();
    range.selectNodeContents(fields.body);
    selection.removeAllRanges();
    selection.addRange(range);
    const clipboard = new DataTransfer();
    clipboard.setData("text/plain", text.body);
    const handled = !fields.body.dispatchEvent(new ClipboardEvent("paste", {
      bubbles: true, cancelable: true, clipboardData: clipboard
    }));
    if (!handled && !fields.body.innerText.trim()) {
      document.execCommand("insertText", false, text.body);
    }
    fields.body.blur();

    const normalize = (value) => value.replace(/\u00a0/g, " ").replace(/\n+/g, "\n").trim();
    if (titleField()?.value !== text.title || normalize(bodyField()?.innerText ?? "") !== normalize(text.body)) {
      throw new Error("图片已带入，文案未能完整核对。请检查编辑页。");
    }
    if (tags.length) await fillTopics(fields.body, tags);
    else show("已带入全部配图和文案，请核对后手动发布。");
  }

  pasteBox.addEventListener("paste", async event => {
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;
    busy = true;
    close.disabled = true;
    try {
      const draft = JSON.parse(event.clipboardData.getData("text/plain"));
      await fillProject(draft);
    } catch (error) {
      show(error instanceof SyntaxError ? "请先在Studio中复制图文。" : error.message);
    } finally { busy = false; close.disabled = false; }
  });

  document.getElementById("content-tools-xiaohongshu-import")?.remove();
  show("从Studio复制图文后，在下方按 ⌘V。");
  document.body.append(host);
  if (automatic) {
    pasteBox.hidden = true;
    busy = true;
    close.disabled = true;
    show("正在准备小红书图文…");
    fillProject(automatic.draft).then(() => {
      if (!onPublishPage() || previews() !== (automatic.draft.images?.length ?? 2)) throw new Error("请在 Safari 核对图片预览数量。");
      automatic.finish(true, status.textContent, topicNotes, topicWarnings);
    }).catch(error => {
      show(error.message);
      automatic.finish(false, error.message);
    }).finally(() => { busy = false; close.disabled = false; });
  } else {
    pasteBox.focus();
  }
})();
