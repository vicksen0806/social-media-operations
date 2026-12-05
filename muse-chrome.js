ObjC.import("Foundation");

function run(argv) {
    const [expectedURL, scriptPath, action, previousPage] = argv;
    const chrome = Application("com.google.Chrome");
    if (!chrome.running()) return "offline";
    const matching = [];
    for (const window of chrome.windows()) {
        for (const tab of window.tabs()) {
            if (tab.url() === expectedURL) {
                matching.push({windowID: window.id(), tabID: tab.id()});
            }
        }
    }
    if (!matching.length) return "missing";
    if (matching.length !== 1) return "duplicate";
    const {windowID, tabID} = matching[0];
    const window = chrome.windows.byId(windowID);
    const tab = window.tabs.byId(tabID);
    if (tab.url() !== expectedURL) return "wrongThread";
    if (scriptPath === "--studio-foreground" || scriptPath === "--studio-select-tab") {
        const activeIndex = window.tabs().findIndex(candidate => candidate.id() === tabID);
        if (activeIndex < 0) return "missing";
        window.minimized = false;
        window.activeTabIndex = activeIndex + 1;
        window.index = 1;
        if (scriptPath === "--studio-select-tab") return "tabSelected";
        chrome.activate();
        return "activationRequested";
    }
    if (action === "--studio-focus-check" && window.activeTab().id() !== tabID) return "tabNotSelected";
    const script = ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(scriptPath, $.NSUTF8StringEncoding, null));
    if (!script) throw Error("Missing Muse script");
    const retry = action === "--studio-retry-reload";
    if (retry && tab.loading()) return "pageLoading";
    const state = tab.execute({javascript: script});
    if (retry) {
        if (state !== previousPage && state !== "navigationError") return state;
        if (tab.loading()) return "pageLoading";
    } else if (action !== "--studio-reload" || !state?.startsWith("ready:")) {
        return state;
    }
    if (tab.url() !== expectedURL) return "wrongThread";
    chrome.reload(tab);
    const reloadedPage = state === "navigationError" ? previousPage : state;
    return "reloaded:" + reloadedPage.slice("ready:".length);
}
