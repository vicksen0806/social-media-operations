const topicMatching = (() => {
    const name = value => (value || "").trim().replace(/^[#＃][ \t]*/, "");
    const searchName = value => name(value).replace(/[A-ZＡ-Ｚ]/g, letter => letter.toLowerCase());
    const folded = value => name(value).normalize("NFC")
        .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "")
        .replace(/[Ａ-Ｚａ-ｚ０-９＿]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
        .toLowerCase().trim();

    function oneEnglishEdit(left, right) {
        if (Math.min(left.length, right.length) < 5 || !/^[a-z]+$/.test(left) || !/^[a-z]+$/.test(right)) return false;
        if (Math.abs(left.length - right.length) > 1) return false;
        const [short, long] = left.length <= right.length ? [left, right] : [right, left];
        let index = 0;
        while (index < short.length && short[index] === long[index]) index++;
        if (short.length !== long.length) return short.slice(index) === long.slice(index + 1);
        return short.slice(index + 1) === long.slice(index + 1) ||
            short[index] === long[index + 1] && short[index + 1] === long[index] &&
            short.slice(index + 2) === long.slice(index + 2);
    }

    function tier(requested, actual, query = requested) {
        const original = folded(requested), candidate = folded(actual), key = folded(query);
        if (!original || !candidate || !key) return Infinity;
        if (original === candidate) return name(requested) === name(actual) ? 0 : 1;
        // A single Latin letter anywhere in a popular tag is not evidence
        // of a match. Keep real stems and compounds, including short names
        // requested in full, without changing CJK prefix searches.
        if (key !== original && /^[a-z]{1,2}$/.test(key) && /^[a-z]{3}/.test(original) &&
            !candidate.includes(original.slice(0, 3)) &&
            !(candidate.length >= 2 && original.startsWith(candidate))) return Infinity;
        // An extended or compound suggestion belongs to the current lookup.
        // An exact match for a shortened key is still a replacement.
        if (candidate.includes(key) || (key === original && oneEnglishEdit(original, candidate))) return 2;
        return Infinity;
    }

    function popularity(text, topic = "") {
        let clean = String(text || "").trim().replace(/^[#＃][ \t]*/, "");
        if (topic && clean.startsWith(topic)) clean = clean.slice(topic.length).trim();
        clean = clean.replace(/[,，]/g, "");
        // Some pickers put the unit first. Require an adjacent, named counter.
        clean = clean.replace(/(?:^|[\n·|•])\s*(播放量|浏览量|阅读量|观看次数|瀏覽量|觀看次數|views|plays|posts|videos)[ \t]*[：:]?\s*(\d+(?:\.\d+)?\s*(?:万亿|[万萬亿億WwKkMmBb])?\+?)(?![\d.])/giu, " $2 $1 ");
        const matches = [...clean.matchAll(/(?:^|[^\p{L}\p{N}.])(\d+(?:\.\d+)?)\s*(万亿|[万萬亿億WwKkMmBb])?\s*\+?\s*(播放(?:量)?|浏览(?:量)?|瀏覽(?:量)?|阅读(?:量)?|閱覽(?:量)?|观看(?:次数)?|觀看(?:次數)?|views?|plays?|次播放量?|次浏览量?|次观看|投稿|作品|笔记|篇笔记|个作品|人参与|人看过|人浏览|个视频|视频|支影片|篇帖子|帖子|則貼文|条推文|posts?|videos?|uses?|次阅读|次瀏覽|次觀看|人讨论|篇内容|条作品|人投稿)/giu)];
        const match = matches.find(m => /播放|浏览|瀏覽|阅读|閱覽|观看|觀看|人看过|views?|plays?/i.test(m[3])) || matches[0];
        if (!match) return null;
        const units = {"万亿": 1e12, 万: 1e4, 萬: 1e4, 亿: 1e8, 億: 1e8, w: 1e4, k: 1e3, m: 1e6, b: 1e9};
        const value = Math.round(Number(match[1]) * (units[match[2]?.toLowerCase()] || 1));
        if (!Number.isFinite(value)) return null;
        const views = /播放|浏览|瀏覽|阅读|閱覽|观看|觀看|人看过|views?|plays?/i.test(match[3]);
        return {value, views, label: match[0].trim().replace(/^[^\d]+/, "")};
    }

    // Only Douyin's native hashtag rows pair a bare number with a name.
    // Stop at the first shared container to avoid borrowing a neighbour's number.
    function douyinCandidate(label) {
        const topic = name(label.textContent);
        const node = label.parentElement?.parentElement || label;
        let metrics = "", count = null, element = label;
        for (let depth = 0; element && depth <= 4; depth++, element = element.parentElement) {
            if (element.querySelectorAll?.('[class*="tag-hash-view-name"]').length > 1) break;
            const raw = element.innerText || element.textContent || "";
            if (!raw) continue;
            const line = raw.replace(/[\u200b\ufeff]/g, "").trim().replace(/^[#＃]\s*/, "");
            if (!topic || !line.startsWith(topic)) continue;
            metrics = raw;
            if (isCreate(raw)) break;
            const tail = line.slice(topic.length).trim();
            if (!tail || /[#＃]/.test(tail)) continue;
            count = popularity(tail);
            if (!count && /^(?:\d{1,3}(?:[,，]\d{3})+|\d+)(?:\.\d+)?\s*[万亿萬億wWkKmMbB]?\+?$/.test(tail)) {
                const parsed = popularity(tail + " views");
                if (parsed) count = {value: parsed.value, views: false, unitless: true, label: tail};
            }
            if (count) break;
        }
        return {node, name: topic, metrics, count, create: isCreate(metrics) || isCreate(node.innerText)};
    }

    // Keep platform units. Post and participation counts are activity, not exposure.
    function low(count) {
        return !!count && count.value < (count.views || count.unitless ? 10000 : 100);
    }

    function metricNote(requested, selected, linked = true) {
        const count = selected.count || popularity(selected.metrics, selected.name);
        const kind = !count ? "unknown" : count.unitless ? "platform" : count.views ? "views" :
            /人参与|人讨论|人投稿/i.test(count.label) ? "participants" : "posts";
        const status = !count ? "unknown" : low(count) ? "low" : "ok";
        return "METRIC " + JSON.stringify({requested: name(requested), actual: linked ? name(selected.name) : null,
            kind, value: count?.value ?? null, label: count?.label || "平台未显示", status: linked ? status : "skipped"});
    }

    // Bilibili uses creator tags, not a popularity-gated topic picker.
    function tagNote(requested, actual) {
        return "METRIC " + JSON.stringify({requested, actual, kind: "tag", value: null,
            label: actual ? "平台未提供" : "未添加", status: actual ? "notProvided" : "skipped"});
    }

    const segmenter = typeof Intl.Segmenter === "function"
        ? new Intl.Segmenter(undefined, {granularity: "grapheme"}) : null;
    function nextQuery(requested, current) {
        const original = name(requested), query = name(current);
        if (!query) return null;
        if (query !== original && query === searchName(original)) return original;
        const chars = segmenter ? Array.from(segmenter.segment(query), item => item.segment) : Array.from(query);
        return chars.slice(0, -1).join("") || null;
    }

    // Shorten fast only after the full spelling has had its normal search
    // budget. Never use this deadline for an existing, still settling choice.
    function emptyPrefixExpired(requested, query, elapsed) {
        if (folded(requested) === folded(query)) return false;
        return elapsed >= (nextQuery(requested, query) ? 480 : 1000);
    }

    function choose(requested, candidates, {query = requested, reserved = [], videoFilter = false} = {}) {
        const used = new Set(reserved.map(folded));
        const ranked = candidates.filter(item => item.name && !item.create && !used.has(folded(item.name)))
            .map(item => ({...item, tier: tier(requested, item.name, query), count: item.count ?? popularity(item.metrics, item.name)}))
            .filter(item => Number.isFinite(item.tier))
            .filter(item => {
                if (!videoFilter) return true;
                if (low(item.count)) return false;
                if (item.tier <= 1) return true; // A confirmed match without a counter still needs review.
                if (!item.count) return false;
                const stem = folded(query);
                const original = folded(requested);
                if (/^\d+$/.test(stem) && original.startsWith(stem)) {
                    const number = original.match(/^\d+/)[0];
                    if (!folded(item.name).includes(number)) return false;
                }
                return !/^\p{Script=Han}$/u.test(stem) || folded(item.name).includes(Array.from(original).slice(0,2).join(""));
            });
        const pool = videoFilter && ranked.some(item => item.count) ? ranked.filter(item => item.count) : ranked;
        const sameName = pool.filter(item => item.tier <= 1);
        const eligible = sameName.length ? sameName : pool;
        const views = eligible.some(item => item.count?.views);
        const count = item => item.count && item.count.views === views ? item.count.value : -1;
        return eligible.sort((a, b) => count(b) - count(a))[0];
    }

    function ready(flow, candidates, elapsed, minimum = 650) {
        const signature = JSON.stringify(candidates.map(item => [item.name, item.metrics, item.create]));
        if (signature !== flow.signature) {
            flow.signature = signature;
            flow.stableAt = Date.now();
        }
        return elapsed >= minimum && Date.now() - flow.stableAt >= 250;
    }

    // A blank menu during debounce is not a negative response. A late row
    // gets a bounded grace period to settle, never a click on a cached node.
    const xhsSearchTimeout = 4000;
    const xhsSearchDeadline = xhsSearchTimeout + 600;
    function xhsSearch(flow, requested, query, candidates, reserved, elapsed, videoFilter = false) {
        const stable = ready(flow, candidates, elapsed);
        const original = folded(requested), key = folded(query);
        const shortened = original !== key;
        const chars = Array.from(original);
        const broad = Array.from(key).length * 2 <= chars.length;
        const unchanged = broad && (!flow.previousSignature || flow.signature === flow.previousSignature);
        // A single Han character shared with a multi-character tag is not
        // enough evidence, even when the platform returns a fresh popular row.
        const weak = shortened && /^\p{Script=Han}$/u.test(key);
        const stem = chars.slice(0, 2).join("");
        const rows = candidates.filter(item => {
            const label = folded(item.name);
            if (weak && !label.includes(stem)) return false;
            return !unchanged || original.includes(label);
        });
        const choice = choose(requested, rows, {query, reserved, videoFilter});
        if (choice) {
            flow.sawChoice = true;
            if (stable && (shortened || choice.tier <= 1 || elapsed >= 3000)) return {choice};
        }
        if (flow.sawChoice) return elapsed < xhsSearchDeadline ? null : {choice: null};
        // Fast-path only a settled, explicit create-only response for this
        // prefix. Empty, stale and still-changing menus need another poll.
        const createOnly = shortened && stable && elapsed >= 1000 && candidates.length &&
            candidates.every(item => item.create && folded(item.name) === key);
        if (createOnly || elapsed >= xhsSearchTimeout) return {choice: null};
        return null;
    }

    function receipt(requested, selected, prefix = "#", query = requested) {
        const shortened = folded(requested) !== folded(query) ? "，缩短为「" + name(query) + "」后找到推荐" : "";
        return folded(requested) === folded(selected.name) ? null :
            (selected.filteredLow ? "同名流量偏低，已用推荐 " :
                selected.filteredUnknown ? "同名未显示流量，已用推荐 " : "无完全同名，已用推荐 ") + prefix + requested + " → " + prefix + selected.name +
            (selected.count ? "（" + selected.count.label + "）" : "") + shortened;
    }

    function isCreate(text) {
        return /新建(?:话题|标签)|创建(?:话题|标签)|(?:create (?:a |new )?|add new )(?:topic|hashtag|tag)/i.test(text || "");
    }

    function offersCreation(requested, candidates) {
        return candidates.some(item => item.create &&
            (!item.name || isCreate(item.name) || folded(item.name) === folded(requested)));
    }

    function skipped(requested, candidates, prefix = "#") {
        return prefix + name(requested) + (offersCreation(requested, candidates)
            ? "（原词仅可新建，未找到可用的已有推荐）" : "（未找到同名或可用的已有推荐）");
    }

    function candidates(rows, {visible, enabled, control = row => row, label} = {}) {
        return rows.filter(row => visible(row) && enabled(row)).map(row => {
            const text = row.innerText || row.textContent || "";
            const raw = label?.(row) || text.split(/\r?\n/)[0];
            const match = raw.trim().match(/^[#＃]([\p{L}\p{M}\p{N}_\p{Cf}]+)/u);
            const create = isCreate(text);
            if (create) return {name: match?.[1], metrics: text, create};
            const node = match && control(row);
            return node && {node, name: match[1], metrics: text, create};
        }).filter(Boolean);
    }

    function limitNotice(root, visible) {
        const number = "(?:\\d+|[一二三四五六七八九十两]+)";
        const subject = "(?:话题|話題|标签|標籤)";
        const phrase = new RegExp(
            `(?:最多|至多|只能|仅能|不可超过|超出|已超过|不能超过|不得超过|上限为).{0,14}${number}\\s*(?:个|個|条|條)?\\s*${subject}` +
            `|${subject}.{0,10}(?:数量已达上限|数量达到上限|数量超限|数量过多|最多|达到上限|达到限制|不能超过|不得超过|上限为)` +
            "|(?:too many)\\s+(?:hash\\s*tags?|topics?|tags?)" +
            "|(?:only(?: add| include| use)?|up to|maximum(?: of)?|limit of|no more than|can(?:not|'t) (?:add|include|use) more than)\\s+(?:\\d+|five|ten|sixty)\\s+(?:hash\\s*tags?|topics?|tags?)" +
            "|(?:hash\\s*tags?|topics?|tags?)\\s+(?:count |number )?(?:limit reached|limit exceeded|cannot exceed|cannot be more than|must not exceed)", "i");
        const advice = /recommend|best practice|建议|建議|推荐|推薦/i;
        const rejection = /too many|can't|cannot|exceed|limit (?:reached|exceeded)|超出|超过|超過|已达|已達|上限|不能|不可|不得/i;
        const selectors = '[role="alert"], [role="status"], [aria-live="assertive"], [aria-live="polite"], [class*="toast" i], [class*="snackbar" i]';
        for (const node of root.querySelectorAll(selectors)) {
            if (!visible(node) || node.closest('[aria-hidden="true"], [hidden]')) continue;
            const text = (node.innerText || node.textContent || "").replace(/\s+/g, " ").trim();
            if (text.length > 180 || advice.test(text) || !phrase.test(text)) continue;
            if (node.matches('[role="status"], [aria-live="polite"]') && !rejection.test(text)) continue;
            return text;
        }
        return null;
    }

    function linkedOptions(editor) {
        const owner = editor.closest('[role="combobox"], [aria-controls], [aria-owns]') || editor;
        const ids = [owner.getAttribute("aria-controls"), owner.getAttribute("aria-owns")].filter(Boolean).join(" ").split(/\s+/);
        const lists = ids.filter(Boolean).map(id => editor.ownerDocument.getElementById(id));
        return lists.flatMap(list => [...(list?.querySelectorAll('[role="option"]') || [])]);
    }

    return {name, searchName, nextQuery, emptyPrefixExpired, folded, tier, choose, ready, xhsSearch, xhsSearchTimeout, xhsSearchDeadline, receipt, low, douyinCandidate, metricNote, tagNote, popularity, candidates, linkedOptions, isCreate, offersCreation, skipped, limitNotice};
})();
