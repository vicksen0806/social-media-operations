// One synchronous Safari poll. The caller owns this flow for one verified draft.
// Confirm the value on the closed form, never by finding the option in a menu.
(function xhsDeclaration(flow) {
    const label = "笔记含AI合成内容", placeholder = "添加内容类型声明";
    const normalize = value => (value || "").replace(/\s+/g, "");
    const visible = el => el.getClientRects().length && getComputedStyle(el).visibility === "visible" &&
        !el.closest('[hidden],[aria-hidden="true"],[contenteditable="true"],textarea,[role="textbox"]');
    const text = el => normalize(el.tagName === "INPUT" ? el.value || el.placeholder : el.innerText);
    const nodes = [...document.querySelectorAll('span,div,label,p,li,button,input,h2,h3,h4,[role="option"],[role="menuitem"]')];
    const exact = value => {
        const matches = nodes.filter(el => normalize(el.tagName === "INPUT" ? el.value || el.placeholder : el.textContent) === value &&
            visible(el) && text(el) === value);
        return matches.filter(el => !matches.some(other => other !== el && el.contains(other)));
    };
    const single = list => {
        if (list.length > 1) throw Error("小红书内容声明控件不唯一，已保留草稿。");
        return list[0];
    };
    const click = el => {
        if (el.closest(':disabled,[aria-disabled="true"],a,button[type="submit"]')) throw Error("小红书内容声明控件不可用。");
        el.scrollIntoView({block: "center"});
        el.click();
        return "pending";
    };
    const settings = single(exact("内容设置"));
    if (!settings) return "pending";
    if (!flow.expanded && !flow.opened) {
        const expand = single(exact("展开").filter(el => Math.abs(
            el.getBoundingClientRect().top - settings.getBoundingClientRect().top) < 45 &&
            settings.parentElement.parentElement?.contains(el)));
        if (expand) { flow.expanded = true; return click(expand); }
    }
    // Exclude copied text in the title/body and the phone preview. The dropdown
    // list itself can also be teleported outside this settings section.
    let section = settings.parentElement;
    while (section && section !== document.body &&
        !/原创声明|添加内容类型声明|笔记含AI合成内容/.test(text(section))) section = section.parentElement;
    if (!section || section === document.body || section.querySelector('[contenteditable="true"]')) return "pending";
    // Safari's creator select opens on focus. Its options live outside the
    // settings panel and remain mounted (zero width) after the menu closes.
    const field = section.querySelector('.declaration-control');
    if (field) {
        const shown = el => el && visible(el) && el.getBoundingClientRect().width > 0;
        const control = single([...section.querySelectorAll('.declaration-control .d-select-wrapper[aria-label="内容类型声明"]')].filter(shown));
        if (!control) { flow.confirmed = false; return "pending"; }
        const value = control.querySelector('.d-select-content');
        const options = [...document.querySelectorAll('.d-options .d-option .d-option-name')]
            .filter(el => shown(el) && text(el) === label);
        const option = single(options);
        if (shown(value) && text(value) === label && !option && control.getAttribute("aria-expanded") !== "true") {
            if (flow.confirmed) return "confirmed";
            flow.confirmed = true;
            return "pending";
        }
        flow.confirmed = false;
        if (flow.chosen || !shown(value) || text(value) !== placeholder) return "pending";
        const blocked = ':disabled,[aria-disabled="true"],a,button[type="submit"],.disabled,.is-disabled';
        if (control.closest(blocked)) throw Error("小红书内容声明控件不可用。");
        if (option) {
            const row = option.closest('.d-option');
            if (document.activeElement !== control || !shown(row) || text(row) !== label ||
                row.closest(blocked) || row.matches('[aria-selected="true"],[aria-checked="true"],.selected,.active,.checked')) return "pending";
            flow.chosen = true;
            row.click();
        } else if (!flow.positioned) {
            control.scrollIntoView({block:"center", behavior:"instant"});
            flow.positioned = true;
        } else if (document.activeElement !== control && (flow.focusAttempts || 0) < 3) {
            flow.focusAttempts = (flow.focusAttempts || 0) + 1;
            control.focus({preventScroll:true});
        }
        return "pending";
    }
    const inMenu = el => {
        if (el.closest('[role="listbox"],[role="menu"],[role="option"],[role="menuitem"],li[class*="option"]')) return true;
        for (let parent = el.parentElement; parent && parent !== section && parent !== document.body; parent = parent.parentElement) {
            const content = text(parent);
            if (content.includes("内容设置")) break;
            if (/虚构演绎|内容包含营销广告|内容来源声明/.test(content)) return true;
        }
        return false;
    };
    const targets = exact(label);
    const selected = single(targets.filter(el => section.contains(el) && !inMenu(el)));
    const trigger = single(exact(placeholder).filter(el => section.contains(el) && !inMenu(el)));
    const option = single(targets.filter(inMenu));
    if (selected && !trigger && !option) {
        if (flow.confirmed) return "confirmed";
        flow.confirmed = true;
        return "pending";
    }
    flow.confirmed = false;
    if (flow.chosen || selected) return "pending";
    if (option && trigger) {
        const choice = option.closest('[role="option"],[role="menuitem"],li') || option;
        if (choice.matches('[aria-selected="true"],[aria-checked="true"],.selected,.active,.checked') ||
            choice.querySelector('input:checked') || text(choice) !== label) return "pending";
        flow.chosen = true;
        return click(option);
    }
    if (trigger && !flow.opened) {
        flow.opened = true;
        return click(trigger);
    }
    return "pending";
})
