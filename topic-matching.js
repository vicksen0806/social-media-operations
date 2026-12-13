const topicMatching = (() => {
    const name = value => (value || "").trim().replace(/^[#＃][ \t]*/, "");
    const searchName = value => name(value).replace(/[A-ZＡ-Ｚ]/g, letter => letter.toLowerCase());
    const hasChinese = value => /\p{Script=Han}/u.test(value);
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

    function tier(requested, actual, joinedSuffix = false, containedQuery = false) {
        if (name(requested) === name(actual)) return 0;
        const left = folded(requested), right = folded(actual);
        if (!left || !right) return Infinity;
        if (left === right) return 1;
        // Facebook suggests compound hashtags without a separator or a length limit.
        if (containedQuery && right.includes(left)) return 2;
        const latin = /^[a-z][a-z0-9_]*$/.test(left);
        const expansion = right.startsWith(left) && (latin
            ? (left.length >= 4 && /^(?:[_ -][\p{L}\p{N}_]|\p{Script=Han})/u.test(right.slice(left.length))) ||
                (joinedSuffix && left.length >= 9 && /^[a-z]{2,6}$/.test(right.slice(left.length)))
            : Array.from(left).length >= 3 && Array.from(right).length - Array.from(left).length <= 6);
        return oneEnglishEdit(left, right) || expansion ? 2 : Infinity;
    }

    function popularity(text, topic = "") {
        let clean = String(text || "").trim().replace(/^[#＃][ \t]*/, "");
        if (topic && clean.startsWith(topic)) clean = clean.slice(topic.length).trim();
        clean = clean.replace(/[,，]/g, "");
        const match = clean.match(/(?:^|[^\p{L}\p{N}.])(\d+(?:\.\d+)?)\s*(万亿|[万萬亿億WwKkMmBb])?\s*\+?\s*(播放(?:量)?|浏览(?:量)?|瀏覽(?:量)?|阅读(?:量)?|閱覽(?:量)?|观看(?:次数)?|觀看(?:次數)?|views?|plays?|次播放|次浏览|次观看|投稿|作品|笔记|篇笔记|个作品|人参与|posts?|videos?|uses?)/iu);
        if (!match) return null;
        const units = {"万亿": 1e12, 万: 1e4, 萬: 1e4, 亿: 1e8, 億: 1e8, w: 1e4, k: 1e3, m: 1e6, b: 1e9};
        const value = Number(match[1]) * (units[match[2]?.toLowerCase()] || 1);
        if (!Number.isFinite(value)) return null;
        const views = /播放|浏览|瀏覽|阅读|閱覽|观看|觀看|views?|plays?/i.test(match[3]);
        return {value, views, label: match[0].trim().replace(/^[^\d]+/, "")};
    }

    function nextDomesticQuery(requested, current) {
        const original = name(requested);
        const query = name(current);
        if (query !== original && query === searchName(original)) return original;
        if (!hasChinese(original)) return null;
        const shortened = Array.from(query).slice(0, -1).join("");
        return hasChinese(shortened) ? shortened : null;
    }

    function choose(requested, candidates, {near = true, reserved = [], joinedSuffix = false, containedQuery = false, domestic = false} = {}) {
        const maxTier = domestic && hasChinese(requested) ? Infinity : near ? 2 : 1;
        const used = new Set(reserved.map(folded));
        const ranked = candidates.filter(item => item.name && !item.create && !used.has(folded(item.name)))
            .map(item => ({...item, tier: tier(requested, item.name, joinedSuffix, containedQuery),
                count: popularity(item.metrics, item.name)}))
            .filter(item => item.tier <= maxTier);
        const sameName = ranked.filter(item => item.tier <= 1);
        const eligible = sameName.length ? sameName : ranked;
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

    // Xiaohongshu may keep suggestions for the previous input on screen.
    // Give the full query time to resolve before considering any substitute.
    const xhsSearchTimeout = 4000;
    function xhsSearch(flow, requested, query, candidates, reserved, elapsed) {
        const stable = ready(flow, candidates, elapsed);
        const original = folded(requested), key = folded(query);
        const related = candidates.filter(item => {
            if (!hasChinese(original)) return true;
            const actual = folded(item.name);
            if (actual === original) return true;
            if (!key || !actual.includes(key)) return false;
            // A broad prefix alone (e.g. 个人) cannot justify a different topic.
            return original.includes(actual) || Array.from(key).length * 2 > Array.from(original).length;
        });
        const choice = choose(requested, related, {domestic: true, reserved});
        if (stable && choice && (choice.tier <= 1 || elapsed >= 3000)) return {choice};
        if (elapsed >= xhsSearchTimeout) return {choice: null};
        return null;
    }

    function receipt(requested, selected, prefix = "#", query = requested) {
        const shortened = folded(requested) !== folded(query) ? "，缩短为「" + name(query) + "」后找到推荐" : "";
        return folded(requested) === folded(selected.name) ? null :
            "无完全同名，已用推荐 " + prefix + requested + " → " + prefix + selected.name +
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

    return {name, searchName, nextDomesticQuery, folded, tier, choose, ready, xhsSearch, xhsSearchTimeout, receipt, popularity, candidates, linkedOptions, isCreate, offersCreation, skipped, limitNotice};
})();
