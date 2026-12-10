// Fill the platform's scheduling controls. No final Post, Save, or Schedule action is clicked.
(platform, requested, probeOnly = false, openYouTubeVisibility) => {
    if (!requested) return "READY";
    const domestic = ["douyin", "xiaohongshu", "bilibili"].includes(platform);
    // Do not leave the upload editor to open X or YouTube's scheduling wizard early.
    if (probeOnly && (platform === "x" || platform === "youtube")) return "unavailable";
    const {year, month, day, hour, minute, timestamp} = requested;
    const target = new Date(timestamp * 1000);
    const now = Date.now();
    if (!Number.isFinite(target.getTime()) || target.getTime() <= now ||
        target.getTime() < now + (requested.minimumLead || 0) * 1000) return "SCHEDULE_REVIEW";
    if ([target.getFullYear(), target.getMonth() + 1, target.getDate(), target.getHours(), target.getMinutes()]
        .some((value, index) => value !== [year, month, day, hour, minute][index])) return "SCHEDULE_TIME_ZONE";

    const pad = value => String(value).padStart(2, "0");
    const date = [year, pad(month), pad(day)].join("-");
    const time = [pad(hour), pad(minute)].join(":");
    const normalize = value => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
    const visible = node => Boolean(node?.getClientRects().length &&
        !node.closest('[hidden], [aria-hidden="true"]') && getComputedStyle(node).visibility !== "hidden");
    const available = node => visible(node) && !node.matches(":disabled, [aria-disabled=true]");
    const all = (selector, root = document) => [...root.querySelectorAll(selector)];
    const only = nodes => nodes.length === 1 ? nodes[0] : null;
    const unique = (selector, root = document) => only(all(selector, root).filter(available));
    const localized = (opts, locale = "en-US") => new Intl.DateTimeFormat(locale, opts).format(target);
    const labels = node => [node.getAttribute("aria-label"), node.title, node.innerText,
        ...Array.from(node.labels || [], label => label.innerText)].map(normalize);
    const exact = (node, names) => labels(node).some(label => names.includes(label));
    const group = unique('ytcp-uploads-review') || unique('#visibility') ||
        unique('[data-testid="scheduleDialog"], [data-e2e="schedule-dialog"]') || document;
    const scheduleLabels = ["schedule", "schedule for later", "schedule this post", "schedule this reel",
        "set date and time", "定时", "定时发布", "预定发布时间", "安排发布时间", "预约发布", "预约投稿"];
    const switchSelectors = 'input[type="radio"], input[type="checkbox"], [role="radio"], [role="switch"], [role="checkbox"]';
    const nativeSwitches = '.d-switch, .semi-switch, .bili-switch, [class*="switch-btn"], [class*="switch-button"], [class*="switch-container"]';
    const combinedSelectors = {
        douyin: '.semi-datepicker-input input, input.semi-datepicker-input, input[placeholder="日期和时间"]',
        xiaohongshu: '.date-picker-container input',
        bilibili: '.date-picker-container input, .datepicker input, input[placeholder*="日期和时间"]'
    };
    const scheduleRow = domestic && (() => {
        const xiaohongshuRow = platform === "xiaohongshu" && unique(".post-time-wrapper", group);
        if (xiaohongshuRow) return xiaohongshuRow;
        const texts = all('span, p, h3, h4, label, div', group)
            .filter(node => available(node) && !node.children.length && normalize(node.innerText) === "定时发布");
        const rows = texts.map(label => {
            for (let row = label.parentElement, depth = 0; row && depth < 5 && row !== group; row = row.parentElement, depth++) {
                if (row.querySelector(switchSelectors + ', ' + nativeSwitches)) return row;
            }
            return null;
        }).filter(Boolean);
        return only([...new Set(rows)]);
    })();
    const findSwitch = () => {
        if (platform === "youtube") {
            const radio = unique('#schedule-radio-button, tp-yt-paper-radio-button[name="SCHEDULE"]', group);
            if (radio) return radio;
        }
        const inputs = all(switchSelectors, group)
            .filter(node => exact(node, scheduleLabels) || exact(node.closest("label") || node, scheduleLabels) ||
                (platform === "tiktok" && /^(?:schedule|scheduled)$/.test(node.value)));
        const labeled = only(inputs.filter(available)) || only(inputs.map(node => node.closest("label")).filter(available)) ||
            only(all('label', group).filter(node => available(node) && exact(node, scheduleLabels) &&
                node.querySelector(switchSelectors)));
        if (labeled || !scheduleRow) return labeled;
        return unique(nativeSwitches, scheduleRow) || unique(switchSelectors, scheduleRow);
    };
    const field = (selector, scope) => only(all(selector, scope).filter(available));
    const form = () => {
        if (scheduleRow && field('input:not([type="radio"]):not([type="checkbox"]), select', scheduleRow)) return scheduleRow;
        const scoped = unique('[data-testid="scheduleDialog"], [data-e2e="schedule-dialog"], [aria-label="Schedule"], [aria-label="定时发布"]', group);
        if (scoped && (scoped.matches('[role="dialog"], fieldset, form') || scoped.querySelector("input, select"))) return scoped;
        if (platform === "x") {
            const dialog = only(all('[role="dialog"]', group).filter(node => visible(node) &&
                node.querySelectorAll("select").length >= 5));
            if (dialog) return dialog;
        }
        const containers = all('ytcp-datetime-picker, [data-e2e*="schedule" i], [class*="schedule" i], [class*="Schedule"]', group)
            .filter(node => visible(node) && node.querySelector('input[type="date"], input[type="time"], select, input[placeholder]'));
        return containers.find(candidate => !containers.some(inner => inner !== candidate && candidate.contains(inner))) || group;
    };
    const stateKey = "__studioNativeSchedule";
    const state = probeOnly ? {} :
        window[stateKey]?.timestamp === timestamp ? window[stateKey] : (window[stateKey] = {timestamp});
    state.status = "未找到定时入口";
    const prepareClick = (control, reason, timeOption = false) => {
        if (!control || !available(control) || Date.now() < (state.nextClick || 0) || state[reason] === control) return false;
        state[reason] = control;
        state.nextClick = Date.now() + 500;
        if (timeOption) {
            control.scrollIntoView({block: "nearest", inline: "nearest"});
            control.dispatchEvent(new MouseEvent("mousedown", {bubbles: true, cancelable: true}));
            control.dispatchEvent(new MouseEvent("mouseup", {bubbles: true, cancelable: true}));
        }
        if (typeof control.click === "function") control.click();
        else control.dispatchEvent(new MouseEvent("click", {bubbles: true, cancelable: true}));
        return true;
    };
    const dismissPicker = reason => {
        if (state[reason] || Date.now() < (state.nextClick || 0)) return;
        state[reason] = true;
        state.nextClick = Date.now() + 500;
        document.activeElement?.blur();
        // Commit through the picker's outside-click handlers, away from submission controls.
        for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
            const EventType = type.startsWith("pointer") ? PointerEvent : MouseEvent;
            document.body.dispatchEvent(new EventType(type, {bubbles: true, cancelable: true}));
        }
    };

    const biliRow = platform === "bilibili" && unique(".time-container", group);
    if (biliRow) {
        const toggle = unique(".time-switch-wrp .switch-container", biliRow);
        if (probeOnly) return toggle ? "available" : "unavailable";
        if (!toggle?.classList.contains("switch-container-active")) {
            state.status = "B 站定时开关未打开";
            delete state.verifiedAt;
            prepareClick(toggle, "biliToggle");
            return "wait";
        }
        const timezone = unique(".date-picker-timezone-wrp input", biliRow);
        const offset = timezone?.value.match(/UTC([+-])(\d{2}):(\d{2})/i);
        if (offset && ((Number(offset[2]) * 60 + Number(offset[3])) * (offset[1] === "+" ? 1 : -1)) !== -target.getTimezoneOffset()) {
            return "SCHEDULE_TIME_ZONE";
        }
        const dateControl = unique(".date-picker-date", biliRow);
        const timeControl = unique(".date-picker-timer", biliRow);
        const datePanel = unique(".date-picker-container", biliRow);
        const timePanel = unique(".time-picker-container", biliRow);
        const pageDate = dateControl?.querySelector(".date-show")?.textContent.trim();
        const pageTime = timeControl?.querySelector(".date-show")?.textContent.trim() || timeControl?.innerText.match(/\b\d{1,2}:\d{2}\b/)?.[0];
        state.status = "B 站网页时间为「" + [pageDate, pageTime].filter(Boolean).join(" ") + "」，目标为「" + date + " " + time + "」";
        if (pageDate !== date) {
            delete state.verifiedAt;
            const panel = datePanel;
            if (!panel) prepareClick(dateControl, "biliOpenDate");
            else {
                const nav = unique(".date-picker-nav-wrp", panel);
                const monthLabel = nav?.innerText.match(/(\d{4})年\s*(\d{1,2})月/);
                if (!monthLabel) return "wait";
                const delta = (year - Number(monthLabel[1])) * 12 + month - Number(monthLabel[2]);
                if (delta === 0) {
                    const days = all(".date-picker-body-item:not(.date-item-disabled)", panel).filter(node => available(node) && normalize(node.innerText) === String(day));
                    prepareClick(only(days), "biliDay");
                } else if (Math.abs(delta) === 1) {
                    const arrows = all("i, button, [role=button]", nav).filter(available);
                    if (arrows.length === 4) prepareClick(arrows[delta > 0 ? 2 : 1], "biliMonth:" + monthLabel[0]);
                }
            }
            return "wait";
        }
        if (pageTime !== time) {
            delete state.verifiedAt;
            const columns = all(".time-picker-container .time-picker-panel-select-wrp", biliRow).filter(visible);
            if (!columns.length) prepareClick(timeControl, "biliOpenTime");
            if (columns.length === 2) {
                for (const [index, text] of [pad(hour), pad(minute)].entries()) {
                    const option = only(all(".time-picker-panel-select-item:not(.time-select-disabled)", columns[index])
                        .filter(node => available(node) && normalize(node.innerText) === text));
                    if (!option) break;
                    if (!option.classList.contains("time-selected")) {
                        prepareClick(option, "biliTime:" + index);
                        break;
                    }
                }
            }
            return "wait";
        }
        if (datePanel || timePanel) {
            state.status = "B 站日期时间已选，正在收起定时面板";
            delete state.verifiedAt;
            if (!prepareClick(timePanel ? timeControl : dateControl, timePanel ? "biliCloseTime" : "biliCloseDate")) {
                dismissPicker("biliDismissPicker");
            }
            return "wait";
        }
        state.verifiedAt ??= Date.now();
        if (Date.now() - state.verifiedAt < 1000) return "wait";
        state.status = "已回读「" + date + " " + time + "」";
        return "SCHEDULE_FIELDS";
    }

    if (platform === "youtube" && !group.matches?.("ytcp-uploads-review, #visibility")) {
        const review = openYouTubeVisibility?.(state);
        if (review === "audience") {
            state.status = "YouTube 等待确认视频受众";
            return "SCHEDULE_REVIEW";
        }
        if (review === "wait") return "wait";
    }
    const scope = form();
    if (platform === "x" && scope === document) {
        prepareClick(unique('[data-testid="scheduleOption"]'), "open");
    }
    const scheduleSwitch = findSwitch();
    if (probeOnly) {
        if (domestic) return scheduleRow && scheduleSwitch ? "available" : "unavailable";
        const inlineFields = scope !== document && field('input[type="date"], input[type="datetime-local"]', scope);
        return inlineFields && scheduleSwitch ? "available" : "unavailable";
    }
    const selected = control => {
        const input = control?.querySelector(switchSelectors) || control;
        if (!input) return false;
        if (typeof input.checked === "boolean") return input.checked;
        return input.matches('[aria-checked="true"], [aria-selected="true"], [data-state="checked"], .d-switch-checked, .semi-switch-checked, .switch-checked, .switch-on, .is-checked, .checked') ||
            [...input.classList].some(name => /(?:^|[-_])switch[-_](?:active|on|checked|open)$/.test(name));
    };
    const managedCombined = domestic && (field(combinedSelectors[platform], scope) ||
        (scheduleRow && field(combinedSelectors[platform], group)));
    const shownByCustomSwitch = scheduleSwitch && !scheduleSwitch.matches(switchSelectors) && managedCombined &&
        !scheduleSwitch.querySelector(switchSelectors) && !scheduleSwitch.hasAttribute("aria-checked");
    const switchOn = selected(scheduleSwitch) || shownByCustomSwitch;
    if (scheduleSwitch && !switchOn) {
        state.status = "定时开关未打开";
        if (prepareClick(scheduleSwitch, "toggle")) return "wait";
    }
    if (platform === "youtube") {
        const visibility = unique("ytcp-video-visibility-select");
        if (visibility) {
            const dateButton = unique("#datepicker-trigger ytcp-dropdown-trigger", visibility);
            const picker = dateButton?.closest("ytcp-datetime-picker");
            const timeInput = picker && unique('input:not([readonly])', picker);
            if (!dateButton || !timeInput) {
                state.status = "YouTube 定时面板未展开";
                prepareClick(unique("#second-container-expand-button", visibility), "youtubeOpenSchedule");
                return "wait";
            }
            const desiredDate = localized({month: "short", day: "numeric", year: "numeric"});
            const desiredMonth = localized({month: "short", year: "numeric"});
            const desiredTime = localized({hour: "numeric", minute: "2-digit", hour12: true});
            // The portal host stays mounted when closed. Only rendered day cells make it actionable.
            const datePicker = only(all("ytcp-date-picker").filter(picker =>
                all(".calendar-day", picker).some(available)));
            const timeMatches = normalize(timeInput.value) === normalize(desiredTime);
            state.status = "YouTube 网页时间为「" + dateButton.innerText.trim() + " " + timeInput.value.trim() +
                "」，目标为「" + desiredDate + " " + desiredTime + "」";
            if (normalize(dateButton.innerText) !== normalize(desiredDate)) {
                delete state.verifiedAt;
                if (!datePicker) prepareClick(dateButton, "youtubeOpenDate");
                else {
                    const monthBlock = only(all(".calendar-month", datePicker).filter(node =>
                        normalize(node.firstElementChild?.textContent) === normalize(desiredMonth)));
                    const dayControl = monthBlock && only(all(".calendar-day", monthBlock).filter(node =>
                        available(node) && !node.classList.contains("disabled") && normalize(node.textContent) === String(day)));
                    if (dayControl) {
                        prepareClick(dayControl, "youtubeDay");
                    } else {
                        state.status += "，未找到可选的目标日期";
                    }
                }
                return "wait";
            }
            if (datePicker) {
                delete state.verifiedAt;
                dismissPicker("youtubeCloseDate");
                return "wait";
            }
            if (!timeMatches || !state.youtubeTimeCommitted) {
                if (!timeMatches) {
                    delete state.verifiedAt;
                    timeInput.focus();
                    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
                    setValue.call(timeInput, desiredTime);
                    timeInput.dispatchEvent(new Event("input", {bubbles: true}));
                    timeInput.dispatchEvent(new Event("change", {bubbles: true}));
                    timeInput.blur();
                }
                state.youtubeTimeCommitted = true;
                dismissPicker("youtubeCloseTime");
                return "wait";
            }
            state.verifiedAt ??= Date.now();
            if (Date.now() - state.verifiedAt < 1000) return "wait";
            state.status = "已回读「" + date + " " + time + "」";
            return "SCHEDULE_FIELDS";
        }
    }
    if (platform === "tiktok" && switchOn) {
        const dateControl = unique('[role="combobox"][aria-label="Select date"]');
        const timeControl = unique('[role="combobox"][aria-label="Select time"]');
        if (dateControl && timeControl) {
            const calendar = unique(".DatePicker__panel");
            const columns = ["Hours", "Minutes"].map(label => unique('[role="listbox"][aria-label="' + label + '"]'));
            const dateDisplay = localized({month: "short", day: "numeric", year: "numeric"});
            const dateCorrect = normalize(dateControl.innerText) === normalize(dateDisplay);
            const currentTime = normalize(timeControl.innerText).match(/\b(\d{1,2}):(\d{2})\b/);
            state.status = "TikTok 当前为「" + dateControl.innerText.trim() + " " + timeControl.innerText.trim() +
                "」，目标为「" + date + " " + time + "」";
            if (!dateCorrect) {
                delete state.verifiedAt;
                if (columns.some(Boolean)) dismissPicker("tiktokCloseForDate");
                else if (!calendar) prepareClick(dateControl, "tiktokOpenDate");
                else {
                    const fullDate = localized({weekday: "long", month: "long", day: "numeric", year: "numeric"});
                    const dayButton = only(all('button.DatePicker__day[aria-label]', calendar).filter(node =>
                        available(node) && normalize(node.getAttribute("aria-label")).replace(/(\d)(?:st|nd|rd|th)\b/g, "$1") === normalize(fullDate)));
                    if (dayButton) prepareClick(dayButton, "tiktokDay");
                    else {
                        const monthNames = Array.from({length: 12}, (_, index) =>
                            new Intl.DateTimeFormat("en-US", {month: "long"}).format(new Date(2020, index, 15)));
                        const header = unique('.DatePicker__header', calendar);
                        const displayed = header?.innerText || "";
                        const currentMonth = monthNames.findIndex(name => displayed.includes(name)) + 1;
                        const currentYear = Number(displayed.match(/\b\d{4}\b/)?.[0]);
                        if (currentMonth && currentYear) {
                            const delta = (year - currentYear) * 12 + month - currentMonth;
                            if (delta) prepareClick(unique('button[aria-label="' + (delta > 0 ? "Next month" : "Previous month") + '"]', calendar),
                                "tiktokMonth:" + currentYear + "-" + currentMonth);
                        }
                    }
                }
                return "wait";
            }
            if (calendar) {
                delete state.verifiedAt;
                dismissPicker("tiktokCloseDate");
                return "wait";
            }
            const values = [hour, minute];
            const mismatch = values.findIndex((value, index) => !currentTime || Number(currentTime[index + 1]) !== value);
            if (mismatch !== -1) {
                delete state.verifiedAt;
                if (!columns.some(Boolean)) prepareClick(timeControl, "tiktokOpenTime");
                else if (columns[mismatch]) {
                    const option = only(all('[role="option"]', columns[mismatch]).filter(node =>
                        available(node) && normalize(node.innerText) === pad(values[mismatch])));
                    if (option && Date.now() >= (state.nextClick || 0)) {
                        option.scrollIntoView({block: "nearest"});
                        prepareClick(option, "tiktokTime:" + mismatch);
                    }
                }
                return "wait";
            }
            if (columns.some(Boolean)) {
                delete state.verifiedAt;
                dismissPicker("tiktokCloseTime");
                return "wait";
            }
            state.verifiedAt ??= Date.now();
            if (Date.now() - state.verifiedAt < 1000) return "wait";
            state.status = "已回读「" + date + " " + time + "」";
            return "SCHEDULE_FIELDS";
        }
    }
    if (!scheduleSwitch && !document.querySelector('[data-testid="scheduleDialog"], ytcp-datetime-picker') &&
        !/tiktok|youtube|x/.test(platform)) {
        const option = only(all('[role="menuitem"], [role="radio"]').filter(node => available(node) &&
            exact(node, ["schedule for later", "定时发布", "安排发布时间"])));
        prepareClick(option, "menu");
    }

    // Presence of a scheduling scope or an affirmative selector is required before touching date fields.
    const schedulingScope = scope !== document && scope !== group ||
        (group !== document && !group.matches('ytcp-uploads-review, #visibility'));
    if ((scheduleSwitch && !switchOn) ||
        (!scheduleSwitch && !schedulingScope && !state.open && !state.menu)) return "wait";
    state.status = "已打开定时，未找到日期时间输入框";
    const zone = field('select[name*="timezone" i], select[aria-label="Time zone" i], [data-testid="schedule-time-zone"]', scope);
    if (zone?.value?.includes("/")) {
        try {
            const local = new Intl.DateTimeFormat("en-GB", {timeZone: zone.value, hour: "2-digit",
                minute: "2-digit", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit"});
            const parts = Object.fromEntries(local.formatToParts(target).map(part => [part.type, part.value]));
            if (parts.year + "-" + parts.month + "-" + parts.day !== date || parts.hour + ":" + parts.minute !== time) {
                return "SCHEDULE_TIME_ZONE";
            }
        } catch (_) { return "SCHEDULE_TIME_ZONE"; }
    }
    const combined = field('input[type="datetime-local"]', scope) || managedCombined ||
        (domestic && field('input[placeholder="日期和时间"], input[placeholder="选择日期时间"], input[placeholder="请选择日期时间"]', scope));
    const dateField = field('input[type="date"]', scope) || field('input[aria-label="Date" i], input[aria-label="日期"], input[placeholder="YYYY-MM-DD" i], input[placeholder="Date" i], input[data-e2e*="date" i]', scope) ||
        only(all('input', scope).filter(node => available(node) && /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(node.value)));
    const timeField = field('input[type="time"]', scope) || field('input[aria-label="Time" i], input[aria-label="时间"], input[placeholder="HH:mm" i], input[placeholder="Time" i], input[data-e2e*="time" i], ytcp-datetime-picker tp-yt-paper-input input', scope) ||
        only(all('input', scope).filter(node => available(node) && /^\d{1,2}:\d{2}(?:\s*[AP]M)?$/i.test(node.value)));
    const readDate = value => {
        const match = String(value).match(/^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?$/);
        if (match) return [Number(match[1]), pad(Number(match[2])), pad(Number(match[3]))].join("-");
        return dateLabels.slice(1).includes(normalize(value)) ? date : null;
    };
    const readTime = value => {
        const match = String(value).trim().match(/^(\d{1,2}):(\d{2})(?::00)?\s*(AM|PM)?$/i);
        if (!match) return null;
        let hours = Number(match[1]);
        if (match[3]) hours = (hours % 12) + (match[3].toUpperCase() === "PM" ? 12 : 0);
        return pad(hours) + ":" + match[2];
    };
    function assign(node, value, verify) {
        if (!node || node.readOnly || verify(node.value)) return;
        const name = node.tagName === "SELECT" ? "HTMLSelectElement" : "HTMLInputElement";
        const win = node.ownerDocument.defaultView;
        const setter = Object.getOwnPropertyDescriptor(win[name].prototype, "value")?.set;
        if (!setter || state.writes?.get(node) === value) return;
        (state.writes ||= new WeakMap()).set(node, value);
        setter.call(node, value);
        node.dispatchEvent(new win.Event("input", {bubbles: true}));
        node.dispatchEvent(new win.Event("change", {bubbles: true}));
    }
    const dateLabels = [date, localized({dateStyle: "full"}), localized({dateStyle: "long"}),
        localized({dateStyle: "medium"}), localized({dateStyle: "short"}),
        localized({year:"numeric", month:"long", day:"numeric"}, "zh-CN"),
        localized({year:"numeric", month:"long", day:"numeric", weekday:"long"}, "zh-CN")].map(normalize);
    const timeLabels = [time, hour + ":" + pad(minute), localized({hour: "numeric", minute: "2-digit"}),
        localized({hour: "numeric", minute: "2-digit", hour12: true})].map(normalize);

    let dateOK = false, timeOK = false;
    if (combined) {
        const combinedParts = value => String(value).trim().match(/^(\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?)[T\s]+(\d{1,2}:\d{2}(?::00)?)$/);
        const readCombined = value => {
            const parts = combinedParts(value);
            return Boolean(parts && readDate(parts[1]) === date && readTime(parts[2]) === time);
        };
        state.status = "网页时间为「" + (combined.value || "空") + "」，目标为「" + date + " " + time + "」";
        if (platform === "xiaohongshu") {
            const picker = unique(".post-time-date-picker-popover-class");
            const correct = readCombined(combined.value);
            if (picker) {
                state.xhsNativePicker = true;
                state.xhsPickerWasOpen = true;
                delete state.verifiedAt;
                if (correct) {
                    dismissPicker("xhsDismissPicker");
                    return "wait";
                }
                const current = combinedParts(combined.value);
                if (!current || readDate(current[1]) !== date) {
                    const header = unique(".d-datepicker-header", picker);
                    const calendarMonth = header?.innerText.match(/(\d{4})年\s*(\d{1,2})月/);
                    if (!calendarMonth) return "wait";
                    const delta = (year - Number(calendarMonth[1])) * 12 + month - Number(calendarMonth[2]);
                    if (delta === 0) {
                        const days = all(".d-datepicker-dates .d-datepicker-cell", picker)
                            .filter(node => available(node) && normalize(node.innerText) === String(day) &&
                                !node.matches('.disabled, .d-datepicker-cell-disabled') &&
                                !node.querySelector('[style*="--color-text-placeholder"]') &&
                                !node.style.color.includes("--color-text-placeholder"));
                        prepareClick(only(days), "xhsDay");
                    } else {
                        const monthArrows = all("svg", header).filter(available);
                        if (monthArrows.length === 4) {
                            prepareClick(monthArrows[delta > 0 ? 2 : 1], "xhsMonth:" + calendarMonth[0]);
                        }
                    }
                    return "wait";
                }
                const columns = all(".d-timepicker-timebar", picker).filter(visible);
                if (columns.length === 2) {
                    const committed = readTime(current[2]).split(":").map(Number);
                    const clicks = state.xhsTimeClicks ||= [];
                    const readOption = node => {
                        // Active rows render the number and unit in separate spans.
                        const value = node.querySelector(".d-text-monospace")?.textContent ?? node.textContent;
                        const match = value.trim().match(/^(\d{1,2})(?:\s*[时分])?$/);
                        return match ? Number(match[1]) : undefined;
                    };
                    // The picker can keep the input's old hour and minute until both values are committed on close.
                    for (const [index, wanted] of [hour, minute].entries()) {
                        const options = all(".d-timepicker-time", columns[index]);
                        const selected = only(options.filter(node => node.matches('[aria-selected="true"], [aria-checked="true"]') ||
                            [...node.classList].some(name => /(?:^|[-_])(?:selected|active)$/.test(name))));
                        const previous = clicks[index];
                        if ((selected ? readOption(selected) : previous?.value ?? committed[index]) === wanted) continue;
                        const option = only(options.filter(node => available(node) &&
                            !node.matches(".disabled, .d-timepicker-time-disabled") && readOption(node) === wanted));
                        if (!option || Date.now() < (state.nextClick || 0)) return "wait";
                        const attempts = previous?.node === option ? previous.attempts : 0;
                        if (attempts >= 2) return "wait";
                        const reason = "xhsTime:" + index;
                        delete state[reason];
                        if (prepareClick(option, reason, true)) clicks[index] = {node: option, value: wanted, attempts: attempts + 1};
                        return "wait";
                    }
                    dismissPicker("xhsDismissPicker");
                }
                return "wait";
            }
            if (state.xhsPickerWasOpen) {
                state.xhsPickerWasOpen = false;
                delete state.xhsDismissPicker;
                delete state.xhsOpenPicker;
                delete state.xhsFocusRetry;
                delete state.xhsOpenCalendarIcon;
                delete state.xhsDay;
                delete state.xhsTimeClicks;
                delete state["xhsTime:0"];
                delete state["xhsTime:1"];
            }
            if (!correct) {
                delete state.verifiedAt;
                if (combined.matches(".d-datepicker-input-filter input")) {
                    if (Date.now() < (state.nextClick || 0)) return "wait";
                    if (state.xhsOpenPicker !== combined) {
                        state.xhsOpenPicker = combined;
                        state.nextClick = Date.now() + 500;
                        // In the current composer, the date picker wrapper opens on focusin.
                        if (document.activeElement === combined) combined.blur();
                        combined.focus({preventScroll: true});
                    } else if (state.xhsFocusRetry !== combined) {
                        state.xhsFocusRetry = combined;
                        state.nextClick = Date.now() + 500;
                        combined.dispatchEvent(new FocusEvent("focusin", {bubbles: true}));
                    } else {
                        prepareClick(unique("svg", combined.closest(".date-picker-container") || scope) || combined, "xhsOpenCalendarIcon");
                    }
                    return "wait";
                }
                if (prepareClick(combined, "xhsOpenPicker")) {
                    state.xhsOpenedAt = Date.now();
                    return "wait";
                }
                if (Date.now() - (state.xhsOpenedAt || 0) >= 500 &&
                    prepareClick(unique("svg", combined.closest(".date-picker-container") || scope), "xhsOpenCalendarIcon")) {
                    state.xhsOpenedAt = Date.now();
                    return "wait";
                }
                // Keep the input path for layouts that expose no native popover.
                if (state.xhsNativePicker || Date.now() - (state.xhsOpenedAt || 0) < 1000) return "wait";
            }
        }
        if (!readCombined(combined.value) && !combined.readOnly && combined.type !== "datetime-local") {
            const win = combined.ownerDocument.defaultView;
            if (state.combinedInput !== combined) {
                state.combinedInput = combined;
                combined.focus();
                const value = date + " " + time;
                Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value").set.call(combined, value);
                combined.dispatchEvent(new win.InputEvent("input", {bubbles: true, inputType: "insertText", data: value}));
                // Synthetic key events invoke the date-picker handler without native form submission.
                combined.dispatchEvent(new win.KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Enter", code: "Enter", keyCode: 13}));
                combined.dispatchEvent(new win.Event("change", {bubbles: true}));
                combined.blur();
                return "wait";
            }
        } else {
            assign(combined, date + "T" + time, readCombined);
        }
        dateOK = timeOK = readCombined(combined.value) && combined.validity.valid;
    } else {
        const dateButton = unique('#datepicker-trigger, [data-e2e="schedule-date"], button[aria-label="Choose date" i]', scope);
        assign(dateField, date, value => readDate(value) === date);
        assign(timeField, timeField?.type === "time" || !/[ap]m/i.test(timeField?.value) ? time : localized({hour: "numeric", minute: "2-digit", hour12: true}),
            value => readTime(value) === time);
        dateOK = Boolean(dateField && readDate(dateField.value) === date && dateField.validity.valid) ||
            Boolean(dateButton && labels(dateButton).some(value => readDate(value) === date));
        timeOK = Boolean(timeField && readTime(timeField.value) === time && timeField.validity.valid);
        if (!dateOK && (dateButton || dateField?.readOnly)) {
            prepareClick(dateButton || dateField, "dateOpened");
            const calendar = unique('[role="grid"], ytcp-date-picker, [class*="calendar" i][role="dialog"]');
            if (calendar) {
                const dateOption = only(all('[data-date], [role="gridcell"], button[aria-label]', calendar).filter(node =>
                    available(node) && (node.getAttribute("data-date") === date || exact(node, dateLabels))));
                if (dateOption) {
                    prepareClick(dateOption, "dateSelected");
                } else {
                    const months = Array.from({length: 12}, (_, index) =>
                        new Intl.DateTimeFormat("en-US", {month: "long"}).format(new Date(2020, index, 15)));
                    const headers = all('caption, h2, h3, [role="heading"], [data-e2e*="month" i]', calendar).filter(visible);
                    for (const header of headers) {
                        const text = normalize(header.innerText);
                        const match = text.match(/^(\d{4})年\s*(\d{1,2})月$/) ||
                            text.match(/^(\d{4})[./-](\d{1,2})$/);
                        const english = text.match(/^([a-z]+)\s+(\d{4})$/);
                        const currentYear = match ? Number(match[1]) : Number(english?.[2]);
                        const currentMonth = match ? Number(match[2]) : months.findIndex(value => normalize(value) === english?.[1]) + 1;
                        if (!currentYear || !currentMonth) continue;
                        const difference = (year - currentYear) * 12 + month - currentMonth;
                        if (!difference || Math.abs(difference) > 12) break;
                        const actions = difference > 0 ? ["next month", "下个月", "下一月"] : ["previous month", "上个月", "上一月"];
                        const arrow = only(all('button, [role="button"]', calendar)
                            .filter(node => available(node) && exact(node, actions)));
                        prepareClick(arrow, "month:" + currentYear + "-" + currentMonth);
                        break;
                    }
                }
            }
        }
        if (dateOK && !timeOK && timeField?.readOnly) {
            prepareClick(timeField, "timeOpened");
            const list = unique('[role="listbox"], [data-e2e*="time-picker" i]');
            if (list) {
                const option = only(all('[role="option"], button', list).filter(node => available(node) && exact(node, timeLabels)));
                prepareClick(option, "timeSelected");
            }
        }
        const selects = all("select", scope).filter(available);
        const byLabel = names => only(selects.filter(node => exact(node, names)));
        const parts = [
            [byLabel(["year", "年"]), [year]],
            [byLabel(["month", "月"]), [month, pad(month), localized({month:"long"}), localized({month:"short"})]],
            [byLabel(["day", "日"]), [day, pad(day)]],
            [byLabel(["hour", "小时", "时"]), [byLabel(["am/pm", "am or pm"]) ? (hour % 12 || 12) : hour]],
            [byLabel(["minute", "分钟", "分"]), [minute, pad(minute)]]
        ];
        const period = byLabel(["am/pm", "am or pm"]);
        if (period) parts.push([period, [hour >= 12 ? "PM" : "AM"]]);
        if (parts.every(([select]) => select)) {
            // Year and month may replace the day options. Re-evaluate each render.
            const results = parts.map(([select, expected]) => {
                const names = expected.map(normalize);
                const options = [...select.options].filter(item => !item.disabled);
                const option = options.find(item => names.includes(normalize(item.textContent))) ||
                    options.find(item => names.includes(normalize(item.value)));
                if (!option) return false;
                assign(select, option.value, value => value === option.value);
                return select.value === option.value;
            });
            dateOK ||= results.slice(0, 3).every(Boolean);
            timeOK ||= results.slice(3).every(Boolean);
        }
    }

    if (!dateOK || !timeOK) {
        delete state.verifiedAt;
        return "wait";
    }
    state.verifiedAt ??= Date.now();
    if (Date.now() - state.verifiedAt < 1000) return "wait";
    state.status = "已回读「" + date + " " + time + "」";
    return "SCHEDULE_FIELDS";
}
