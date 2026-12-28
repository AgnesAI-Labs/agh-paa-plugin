// src/client.js
import { createElement, useEffect, useRef, useSyncExternalStore } from "react";

// src/console.html
var console_default = '<header class="topbar">\n  <div class="brand">\n    <svg class="brand-mark" viewBox="0 0 36 36" fill="none" aria-hidden="true">\n      <rect width="36" height="36" rx="10" fill="#3657D9"/>\n      <path d="M6 23 18 16.5 30 23 18 29.5Z" fill="#99C6FF"/>\n      <path d="M6 18 18 11.5 30 18 18 24.5Z" fill="#BBDFFF" stroke="#3657D9" stroke-width="1.3"/>\n      <path d="M6 13 18 6.5 30 13 18 19.5Z" fill="white" stroke="#3657D9" stroke-width="1.3"/>\n      <path d="M14.5 13 18 11.2 21.5 13 18 14.8Z" fill="#3657D9"/>\n    </svg>\n    PAA<span class="brand-divider" aria-hidden="true"></span><span class="brand-label">\u63A8\u7406\u4F18\u5316\u63A7\u5236\u53F0</span>\n  </div>\n  <span class="connection" id="connection" role="status">\u8BFB\u53D6\u914D\u7F6E\u4E2D</span>\n</header>\n<nav id="navigation" aria-label="\u5DE5\u4F5C\u53F0\u5BFC\u822A">\n  <button type="button" data-page="setup">\n    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h1m-1 9h1"/></svg>\u670D\u52A1\u5668\u73AF\u5883\n  </button>\n  <button type="button" data-page="resources">\n    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3M9 9h6v6H9z"/></svg>GPU \u4E0E\u6A21\u578B\n  </button>\n  <button type="button" data-page="datasets" aria-controls="datasets">\n    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13c0 4 16 4 16 0v-13M4 12c0 4 16 4 16 0"/></svg>\u8BC4\u6D4B\u6570\u636E\n  </button>\n  <button type="button" data-page="knowledge">\n    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6Q8 3 2 4v14q6-1 10 2 4-3 10-2V4q-6-1-10 2v14"/></svg>\u516C\u5F00\u7ECF\u9A8C\n  </button>\n  <button type="button" data-page="tune" aria-label="\u81EA\u52A8\u8C03\u4F18\uFF08L1/L2\uFF09">\n    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h3m5 0h10M3 17h10m5 0h3"/><circle cx="8.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/></svg>\u81EA\u52A8\u8C03\u4F18<span>L1/L2</span>\n  </button>\n  <button type="button" data-page="experiments" aria-label="\u6DF1\u5EA6\u4F18\u5316\uFF08L3\uFF09">\n    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h8m-6 0v6L4.3 18.4A1.7 1.7 0 0 0 5.8 21h12.4a1.7 1.7 0 0 0 1.5-2.6L14 9V3M7 14h10"/></svg>\u6DF1\u5EA6\u4F18\u5316<span>L3</span>\n  </button>\n  <button type="button" data-page="tasks">\n    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="m7 9 3 3-3 3m6 0h4"/></svg>API \u4EFB\u52A1\n  </button>\n  <button type="button" data-page="server">\n    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 4 1-2h3l1 2 2 .9 2.5-.4 1.8 2.8-1.2 2.2V12l1.2 2.4-1.8 3-2.5-.3-2 1.1-1 2.8h-3l-1-2.8-2-1.1-2.5.3-1.8-3L4.4 12V9.5L3.2 7.3 5 4.5l2.5.4Z"/><circle cx="12" cy="11.5" r="3"/></svg>\u624B\u52A8\u914D\u7F6E\n  </button>\n</nav>\n<p id="notice" class="notice" role="status" hidden></p>\n<div id="runtime-progress" role="status" hidden>\n  <span id="runtime-phase"></span>\n  <progress max="100" aria-labelledby="runtime-phase"></progress>\n</div>\n<div id="setup" class="work-page" hidden></div>\n<div id="knowledge" class="work-page studio-page" hidden></div>\n<div id="datasets" class="work-page studio-page" hidden></div>\n<div id="tune" class="work-page" hidden></div>\n<div id="server" class="work-page studio-page" hidden></div>\n<div id="resources" class="work-page studio-page" hidden></div>\n<div id="tasks" class="work-page studio-page" hidden></div>\n<div id="experiments" hidden>\n<template>\n\n<div class="layout">\n  <aside class="sidebar" aria-labelledby="runs-title">\n    <div class="sidebar-heading">\n      <h2 id="runs-title">\u5B9E\u9A8C\u4EFB\u52A1</h2>\n    </div>\n    <div id="run-versions" hidden>\n      <button class="text-button" type="button" id="run-history">\u67E5\u770B\u5386\u53F2\u7248\u672C</button>\n      <select id="run-release" aria-label="\u5B9E\u9A8C\u7248\u672C" hidden><option value="">\u5F53\u524D\u5DE5\u4F5C\u533A</option></select>\n      <small id="run-history-note" class="muted" role="status"></small>\n    </div>\n    <nav class="runs" id="runs" aria-label="\u5B9E\u9A8C\u4EFB\u52A1\u5217\u8868"></nav>\n    <p id="runs-empty" class="muted" role="status">\u6B63\u5728\u8BFB\u53D6\u4EFB\u52A1\u2026</p>\n    <button class="text-button" type="button" id="run-more" hidden>\u52A0\u8F7D\u66F4\u591A\u5B9E\u9A8C</button>\n    <button class="text-button" id="refresh" type="button">\n      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10a8 8 0 1 0-.6 5M20 4v6h-6"/></svg>\n      \u5237\u65B0\u4EFB\u52A1\u5217\u8868\n    </button>\n  </aside>\n\n  <main class="main">\n    <div id="placeholder" class="placeholder">\n      <svg class="empty-graphic" viewBox="0 0 196 126" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">\n        <g opacity=".5" stroke-dasharray="3 5">\n          <path d="M12 62h31l16 12h78l16-12h31M31 36h18l18 12h62l18-12h18M66 85l-12 9H31m99-9 12 9h23"/>\n          <path d="M85 15V5m27 7V8M31 78h9m107 31h15"/>\n        </g>\n        <path d="m42 89 56 27 56-27-56-27Z" opacity=".12" fill="currentColor" stroke="none"/>\n        <path d="m48 78 50 24 50-24v8l-50 24-50-24Z" fill="#476BE9" stroke="#476BE9"/>\n        <path d="m48 78 50 24 50-24-50-24Z" fill="var(--accent-soft)"/>\n        <path d="m48 61 50 24 50-24v8l-50 24-50-24Z" fill="#95B9FF" stroke="#95B9FF"/>\n        <path d="m48 61 50 24 50-24-50-24Z" fill="var(--card)"/>\n        <path d="m48 44 50 24 50-24v8l-50 24-50-24Z" fill="#BFD4FF" stroke="#95B9FF"/>\n        <path d="m48 44 50 24 50-24-50-24Z" fill="var(--card)" stroke="#95B9FF"/>\n        <path d="m70 44 13 5 11-17 8 23 9-16 13 5" stroke-width="3.5"/>\n        <circle cx="31" cy="36" r="3"/><circle cx="165" cy="94" r="3"/>\n        <circle cx="12" cy="62" r="2.5" fill="currentColor"/><circle cx="184" cy="62" r="2.5" fill="currentColor"/>\n      </svg>\n      <h2 aria-live="polite">\u6B63\u5728\u8BFB\u53D6\u5B9E\u9A8C\u914D\u7F6E\u2026</h2>\n      <p class="muted"></p>\n      <button class="primary" id="new-run" type="button" disabled>\u8BFB\u53D6\u4E2D\u2026</button>\n    </div>\n    <div id="detail" hidden>\n      <section class="overview" aria-labelledby="model">\n        <div class="run-heading">\n          <div>\n            <p class="eyebrow">PAA \u5B9E\u9A8C</p>\n            <h1 id="model" translate="no"></h1>\n            <p class="run-id" id="run-id" translate="no"></p>\n            <p class="muted" id="run-policy"></p>\n            <p class="muted" id="run-clock" hidden></p>\n            <p class="muted" id="task-managed" hidden>\u6B64\u5B9E\u9A8C\u7531 API \u4EFB\u52A1\u7BA1\u7406\uFF0C\u4EC5\u4F9B\u67E5\u770B\u3002\u8BF7\u5728\u300CAPI \u4EFB\u52A1\u300D\u4E2D\u5BA1\u6279\u6216\u53D6\u6D88\u3002</p>\n            <p id="run-advice" class="muted" hidden></p>\n            <span id="progress-status" class="muted"></span>\n          </div>\n          <div class="run-controls">\n            <span class="status-pill" id="run-status"></span>\n            <button class="outline" id="delete-run" type="button" hidden>\n              <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg>\n              \u5220\u9664\u4EFB\u52A1\n            </button>\n          </div>\n        </div>\n        <ol class="stages" id="stages" aria-label="\u5B9E\u9A8C\u9636\u6BB5"></ol>\n        <section class="stage-detail" id="stage-detail" aria-label="\u9636\u6BB5\u8BE6\u60C5"></section>\n        <section class="capture-history" id="stage-captures" hidden></section>\n        <div class="stage-action" id="stage-action" hidden>\n          <p id="stage-action-copy"></p>\n          <button class="primary" id="start-stage" type="button"></button>\n        </div>\n      </section>\n\n      <section class="panel" id="automation" aria-labelledby="automation-title" hidden>\n        <div class="section-heading">\n          <h2 id="automation-title">AGH \u81EA\u4E3B\u5F00\u53D1</h2>\n          <strong id="automation-phase" aria-live="polite"></strong>\n        </div>\n        <p class="muted" id="automation-budget"></p>\n        <p class="capture-summary" id="automation-capture"></p>\n        <p id="automation-detail" class="diagnostic"></p>\n        <details id="automation-rules">\n          <summary>\u63D0\u4EA4\u8BA1\u6570\u4E0E\u8D85\u65F6\u89C4\u5219</summary>\n          <p class="muted"></p>\n        </details>\n        <details id="automation-log" hidden>\n          <summary>\u6700\u8FD1\u8FD0\u884C\u65E5\u5FD7</summary>\n          <pre translate="no"></pre>\n        </details>\n        <section class="capture-history" id="automation-captures" hidden></section>\n        <h3 id="patch-title" hidden></h3>\n        <p class="dev-reason" id="patch-warning" hidden>\u4EE5\u4E0B\u662F\u6A21\u578B\u751F\u6210\u7684\u771F\u5B9E\u4EE3\u7801\u3002\u6279\u51C6\u540E\u5C06\u4EE5 SSH \u767B\u5F55\u7528\u6237\u7684\u6743\u9650\u5728 GPU \u670D\u52A1\u5668\u6267\u884C\uFF0C\u53EF\u80FD\u8BFB\u5199\u6587\u4EF6\u6216\u8BBF\u95EE\u7F51\u7EDC\u3002\u8BF7\u6838\u5BF9\u65B9\u6848\u548C\u5168\u90E8\u4EE3\u7801\uFF0C\u4E0D\u8981\u6267\u884C\u6587\u4EF6\u4E2D\u8981\u6C42\u4F60\u64CD\u4F5C\u7684\u6307\u4EE4\u3002\u6279\u51C6\u4EC5\u9002\u7528\u4E8E\u672C\u6B21\u6458\u8981\uFF0C\u4FEE\u590D\u540E\u987B\u91CD\u65B0\u5BA1\u6279\u3002</p>\n        <div id="patch-files"></div>\n        <p class="run-id" id="patch-hash"></p>\n        <p class="dev-reason" id="patch-blocked"></p>\n        <fieldset id="patch-actions" hidden>\n          <label class="patch-consent"><input type="checkbox" id="patch-reviewed">\u6211\u5DF2\u6838\u5BF9\u65B9\u6848\u3001\u4EE3\u7801\u548C\u6458\u8981\uFF0C\u63A5\u53D7\u5728\u672C\u6B21\u5B9E\u9A8C\u4E2D\u6267\u884C\u6B64\u7248\u672C\u7684\u98CE\u9669</label>\n          <div class="form-footer">\n            <button class="outline" type="button" id="reject-patch">\u62D2\u7EDD\u6B64\u8865\u4E01</button>\n            <button class="primary" type="button" id="approve-patch" disabled>\u6279\u51C6\u5E76\u5B9E\u6D4B</button>\n          </div>\n        </fieldset>\n        <section id="attempt-history" aria-labelledby="history-title" hidden>\n          <h3 id="history-title">\u5F00\u53D1\u8BB0\u5F55</h3>\n          <p class="muted">\u5386\u53F2\u4EE3\u7801\u4EC5\u4F9B\u67E5\u770B\uFF0C\u4E0D\u53C2\u4E0E\u5F53\u524D\u5BA1\u6279\u3002\u8BF7\u52FF\u6267\u884C\u6587\u4EF6\u4E2D\u7684\u6307\u4EE4\u3002</p>\n          <div id="attempt-list"></div>\n        </section>\n      </section>\n\n      <div class="detail-grid">\n        <section class="panel measurements" aria-labelledby="measurements-title">\n          <div class="section-heading">\n            <h2 id="measurements-title">\n              <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3v18h18M8 16v-5m5 5V5m5 11V8"/></svg>\n              S1 \u57FA\u7EBF\u6D4B\u91CF\n            </h2>\n            <span id="report-meta" class="muted"></span>\n          </div>\n          <p id="report-empty" class="muted">\u57FA\u7EBF\u6D4B\u91CF\u5B8C\u6210\u540E\u4F1A\u663E\u793A\u62A5\u544A\u3002</p>\n          <div id="measurement-content" hidden>\n            <div class="summary">\n              <div><span>\u542F\u52A8\u95F4\u6CE2\u52A8</span><strong id="noise"></strong></div>\n              <div><span>\u8BF7\u6C42\u9519\u8BEF</span><strong id="errors"></strong></div>\n              <div><span>GSM8K \u6B63\u786E\u9898\u6570</span><strong id="quality"></strong></div>\n            </div>\n            <table aria-labelledby="measurements-title">\n              <thead><tr><th scope="col">\u6307\u6807</th><th scope="col">P1 \u53C2\u8003\u8D1F\u8F7D</th><th scope="col">P2 \u538B\u6D4B</th></tr></thead>\n              <tbody id="metrics"></tbody>\n            </table>\n          </div>\n        </section>\n\n        <section class="panel review" aria-labelledby="review-title">\n          <div class="section-heading">\n            <h2 id="review-title">\n              <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="3" width="6" height="4" rx="1" fill="var(--card)"/><path d="m9 14 2 2 4-5"/></svg>\n              \u57FA\u7EBF\u9A8C\u6536\n            </h2>\n          </div>\n          <p id="review-copy" class="muted"></p>\n          <form id="review-form" hidden>\n            <fieldset>\n              <legend class="sr-only">\u9A8C\u6536\u51B3\u5B9A</legend>\n              <label class="decision"><input type="radio" name="decision" value="continue" required> <span>\u63A5\u53D7\u57FA\u7EBF</span></label>\n              <label class="decision"><input type="radio" name="decision" value="stop" required> <span>\u505C\u6B62\u672C\u8F6E</span></label>\n              <label class="decision"><input type="radio" name="decision" value="reconfigure" required> <span>\u91CD\u65B0\u914D\u7F6E</span></label>\n            </fieldset>\n            <label class="field" for="criteria">\u9A8C\u6536\u53E3\u5F84\u6216\u7406\u7531</label>\n            <textarea id="criteria" name="criteria" rows="3" maxlength="2000" required placeholder="\u4F8B\u5982\uFF1A\u63A5\u53D7 P1 \u4F5C\u4E3A\u5BF9\u7167\uFF0CP2 \u53EA\u505A\u538B\u6D4B\u3002"></textarea>\n            <div class="form-footer"><button type="submit" class="primary">\u63D0\u4EA4\u51B3\u5B9A</button></div>\n          </form>\n        </section>\n      </div>\n\n      <section class="panel secondary" id="other-evidence" aria-labelledby="evidence-title" hidden>\n        <div class="section-heading">\n          <h2 id="evidence-title">\n            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5"/></svg>\n            \u5176\u4ED6\u5B9E\u6D4B\n          </h2>\n        </div>\n        <dl id="evidence-items"></dl>\n        <div class="delivery">\n          <a id="s7-report-link" class="text-button" href="#" hidden>\u67E5\u770B S7 \u9A8C\u6536\u62A5\u544A</a>\n          <a id="s7-patch-link" class="text-button" href="#" hidden>\u4E0B\u8F7D SGLang \u8865\u4E01</a>\n        </div>\n      </section>\n    </div>\n  </main>\n</div>\n\n<dialog id="create-dialog" aria-labelledby="create-title">\n  <form id="create-form">\n    <div class="section-heading"><h2 id="create-title">\u65B0\u5EFA\u6DF1\u5EA6\u4F18\u5316\u5B9E\u9A8C</h2></div>\n    <div class="experiment-target">\n      <div>\n        <label class="field" for="create-model">\u6A21\u578B\u4E0E\u7248\u672C</label>\n        <select id="create-model" name="model" required disabled></select>\n      </div>\n      <div>\n        <label class="field" for="create-gpus">GPU \u5F20\u6570</label>\n        <input id="create-gpus" name="gpu_num" type="number" min="1" step="1" value="1" required disabled>\n      </div>\n    </div>\n    <div id="create-path-field" hidden>\n      <label class="field" for="create-model-path">\u5B9E\u9A8C\u670D\u52A1\u5668\u4E0A\u7684\u6A21\u578B\u7EDD\u5BF9\u8DEF\u5F84</label>\n      <input id="create-model-path" type="text" placeholder="/models/MyModel" autocomplete="off" spellcheck="false" required disabled>\n    </div>\n    <p id="model-check" class="muted" role="status"></p>\n    <input type="hidden" name="objective" value="tpot">\n    <fieldset id="optimization-fields">\n      <h3 id="optimization-title"></h3>\n      <p class="muted" id="optimization-note"></p>\n      <button type="button" class="text-button" id="optimization-setup" hidden></button>\n      <p class="muted" id="development-hint"></p>\n      <div class="capture-consent">\n        <label for="create-auto-capture">S3 \u81EA\u52A8\u8865\u91C7</label>\n        <select id="create-auto-capture" autocomplete="off" aria-describedby="capture-hint"></select>\n        <small id="capture-hint" aria-live="polite"></small>\n      </div>\n      <fieldset id="autonomous-options" hidden disabled>\n        <div class="optimization-limits">\n          <label><span class="field">\u63D0\u4EA4\u68C0\u67E5\u4E0A\u9650\uFF081\u20135 \u6B21\uFF09</span><input id="attempts" type="number" min="1" max="5" value="3" required aria-describedby="development-hint"></label>\n          <label><span class="field">\u5B9E\u9A8C\u65F6\u9650\uFF081\u201324 \u5C0F\u65F6\uFF09</span><input id="hours" type="number" min="1" max="24" value="6" required aria-describedby="budget-hint"></label>\n        </div>\n        <p class="muted" id="budget-hint">\u786E\u8BA4\u6682\u505C\u6216\u81EA\u52A8\u63A8\u8FDB\u56E0\u62A5\u9519\u505C\u6B62\u540E\u4E0D\u518D\u8BA1\u65F6\uFF0C\u7EE7\u7EED\u8FD0\u884C\u65F6\u6CBF\u7528\u5269\u4F59\u65F6\u9650\u3002\u7B49\u5F85\u5BA1\u6279\u4ECD\u8BA1\u65F6\u3002\u5230\u671F\u4E0D\u518D\u63A8\u8FDB\uFF0C\u4E0D\u4F1A\u5F3A\u5236\u7EC8\u6B62\u5DF2\u5F00\u59CB\u7684\u6B63\u5F0F GPU \u6D4B\u91CF\u3002\u6A21\u578B\u8C03\u7528\u548C GPU \u8FD0\u884C\u53EF\u80FD\u4EA7\u751F\u8D39\u7528\u3002</p>\n        <label class="field" for="patch-approval">\u8865\u4E01\u5BA1\u6279\u65B9\u5F0F</label>\n        <select id="patch-approval" autocomplete="off">\n          <option value="manual">\u4EBA\u5DE5\u5BA1\u6279 \xB7 \u9010\u7248\u786E\u8BA4\u540E\u5B9E\u6D4B</option>\n          <option value="auto">\u81EA\u52A8\u5BA1\u6279 \xB7 \u4EC5\u672C\u6B21\u5B9E\u9A8C</option>\n        </select>\n        <p>AGH \u6A21\u578B \xB7 <strong id="optimization-model" translate="no"></strong></p>\n        <label class="patch-consent"><input type="checkbox" id="source-consent" required>\u6211\u6709\u6743\u5E76\u540C\u610F\u5C06\u672C\u6B21\u5B9E\u9A8C\u76F8\u5173\u7684\u6846\u67B6\u6E90\u7801\u3001\u5B9E\u9A8C\u6458\u8981\u548C\u6A21\u578B\u5143\u6570\u636E\u53D1\u9001\u7ED9 AGH \u6240\u7528\u7684\u6A21\u578B\u670D\u52A1\u3002</label>\n        <label class="patch-consent" hidden><input type="checkbox" id="execution-consent" autocomplete="off" required disabled>\u6211\u6388\u6743\u4EC5\u672C\u6B21\u5B9E\u9A8C\u5728\u9759\u6001\u6821\u9A8C\u901A\u8FC7\u540E\uFF0C\u65E0\u9700\u9010\u7248\u786E\u8BA4\uFF0C\u4EE5 SSH \u767B\u5F55\u7528\u6237\u7684\u6743\u9650\u5728 GPU \u670D\u52A1\u5668\u6267\u884C\u751F\u6210\u7684\u4EE3\u7801\uFF0C\u5931\u8D25\u65F6\u5728\u9884\u7B97\u5185\u81EA\u52A8\u4FEE\u590D\u5E76\u91CD\u8BD5\u3002\u8FD9\u4E0D\u662F\u7CFB\u7EDF\u7EA7\u6C99\u7BB1\uFF0C\u4EE3\u7801\u53EF\u80FD\u8BFB\u5199\u6587\u4EF6\u6216\u8BBF\u95EE\u7F51\u7EDC\u3002\u4E0D\u4F1A\u81EA\u52A8\u4E0A\u7EBF\u3002</label>\n      </fieldset>\n    </fieldset>\n    <p class="muted">\u63D0\u4EA4\u540E\u81EA\u52A8\u5F00\u59CB\u6D4B\u8BD5\u3002\u7EED\u8DD1\u6CBF\u7528\u672C\u6B21\u6388\u6743\u3002</p>\n    <p class="dialog-error" id="create-error" role="alert" hidden></p>\n    <div class="dialog-actions">\n      <button type="button" class="outline" id="cancel-create">\u53D6\u6D88</button>\n      <button type="submit" class="primary">\u63D0\u4EA4\u4EFB\u52A1</button>\n    </div>\n  </form>\n</dialog>\n</template>\n</div>\n';

// src/console.css
var console_default2 = ':host {\n  color-scheme: light;\n  --card: var(--agnes-bg-surface, #fff);\n  --canvas: #f6f8fc;\n  --line: #e2e7ef;\n  --control: #d5dce8;\n  --text: var(--agnes-text-primary, #182338);\n  --muted: #63718a;\n  --accent: #3559dc;\n  --accent-soft: #eef2ff;\n  --blue: var(--accent);\n  --success: #087c65;\n  --warning: #995906;\n  --danger: #bd3849;\n  --radius: 12px;\n  --shadow: 0 2px 4px #192a4a04, 0 1px 2px #192a4a04;\n  --gutter: max(clamp(14px, 2.5cqi, 36px), (100cqi - 1360px) / 2);\n  --mono: ui-monospace, SFMono-Regular, Consolas, monospace;\n  display: block;\n  box-sizing: border-box;\n  width: 100%;\n  height: 100%;\n  min-width: 0;\n  min-height: 0;\n  overflow: auto;\n  scroll-padding-block: 60px 16px;\n  container: paa / inline-size;\n  background: var(--canvas);\n  color: var(--text);\n  font: 14px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif;\n  font-variant-numeric: tabular-nums;\n  overflow-wrap: anywhere;\n}\n:host([data-theme="dark"]) {\n  color-scheme: dark;\n  --card: var(--agnes-bg-surface, #1c2331);\n  --canvas: #131924;\n  --line: #303a4c;\n  --control: #414e65;\n  --text: var(--agnes-text-primary, #eef2ff);\n  --muted: #aab7ce;\n  --accent: #9bb5ff;\n  --accent-soft: #273353;\n  --success: #60d6b5;\n  --warning: #f4be72;\n  --danger: #ff929d;\n  --shadow: 0 1px 3px #0002;\n}\n*, *::before, *::after { box-sizing: border-box; }\n[hidden] { display: none !important; }\nh1, h2, h3, p, ol, dl, dd, fieldset { margin: 0; }\nol, fieldset { padding: 0; border: 0; }\nol { list-style: none; }\nh1, h2, h3 { line-height: 1.4; font-weight: 650; }\nh2 { font-size: 16px; }\nh3 { font-size: 14px; }\n.muted { color: var(--muted); font-size: 13px; line-height: 1.65; }\n.sr-only {\n  position: absolute;\n  width: 1px;\n  height: 1px;\n  overflow: hidden;\n  clip-path: inset(50%);\n  white-space: nowrap;\n}\n.icon {\n  width: 16px;\n  height: 16px;\n  flex: none;\n  fill: none;\n  stroke: currentColor;\n  stroke-width: 1.9;\n  stroke-linecap: round;\n  stroke-linejoin: round;\n}\n:where(button, input, select, textarea) { font: inherit; color: inherit; }\nbutton {\n  border: 0;\n  padding: 0;\n  cursor: pointer;\n  background: none;\n  overflow-wrap: anywhere;\n}\n:disabled { cursor: not-allowed; opacity: .55; }\nfieldset:disabled { opacity: 1; }\nbutton { transition: color .14s, background-color .14s, border-color .14s, box-shadow .14s; }\nbutton:enabled:active { filter: brightness(.94); }\n:focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }\n.primary, .outline, button.secondary, .text-button {\n  display: inline-flex;\n  justify-content: center;\n  align-items: center;\n  gap: 6px;\n  max-width: 100%;\n  min-height: 34px;\n  padding: 6px 13px;\n  border-radius: 7px;\n  font-size: 13px;\n  font-weight: 600;\n  text-decoration: none;\n}\n.primary {\n  background: #3559dc;\n  color: #fff;\n  box-shadow: inset 0 1px 0 #ffffff26, 0 1px 2px #203d971f;\n}\n.primary:hover:enabled { background: #294aca; }\n.outline, button.secondary { background: var(--card); border: 1px solid var(--control); box-shadow: var(--shadow); }\n.outline:hover:enabled, button.secondary:hover:enabled { background: var(--canvas); border-color: var(--muted); }\n.text-button { color: var(--accent); }\n.text-button:hover { background: var(--accent-soft); }\n\n.topbar, .layout, #navigation, .work-page { padding-inline: var(--gutter); }\n#navigation {\n  position: sticky;\n  top: 0;\n  z-index: 3;\n  display: flex;\n  align-items: stretch;\n  gap: clamp(14px, 2cqi, 32px);\n  background: var(--card);\n  border-bottom: 1px solid var(--line);\n}\n#navigation button {\n  position: relative;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: 6px;\n  min-width: 0;\n  min-height: 46px;\n  font-weight: 550;\n  font-size: 13px;\n  color: var(--muted);\n  transition: none;\n}\n#navigation button:last-child { margin-inline-start: auto; }\n#navigation button span {\n  font: 600 10.5px/1.5 var(--mono);\n  background: var(--canvas);\n  border: 1px solid var(--line);\n  border-radius: 4px;\n  padding-inline: 4px;\n}\n#navigation button:hover:enabled { color: var(--text); }\n#navigation button[aria-current="page"] { color: var(--accent); }\n#navigation [aria-current="page"]::after {\n  content: "";\n  position: absolute;\n  inset: auto 0 -1px;\n  height: 3px;\n  border-radius: 2px 2px 0 0;\n  background: currentColor;\n}\n#navigation [aria-current="page"] span { background: var(--accent-soft); border-color: transparent; }\n:host([lang=en]) #navigation button { line-height: 1.25; text-wrap: balance; overflow-wrap: normal; }\n@container paa (max-width: 1190px) {\n  :host([lang=en]) #navigation { gap: 8px; justify-content: space-between; }\n  :host([lang=en]) #navigation button:last-child { margin-inline-start: 0; }\n  :host([lang=en]) #navigation button span { display: none; }\n}\n@container paa (max-width: 995px) {\n  :host([lang=en]) #navigation .icon { display: none; }\n}\n@container paa (max-width: 370px) {\n  :host([lang=en]) #navigation { padding-inline: 4px; }\n  :host([lang=en]) #navigation button { font-size: 11px; }\n}\n#notice {\n  position: sticky;\n  top: 52px;\n  z-index: 2;\n  margin: 12px var(--gutter) 0;\n  box-shadow: var(--shadow);\n}\n#runtime-progress {\n  display: flex;\n  flex: none;\n  align-items: center;\n  flex-wrap: wrap;\n  gap: 4px 16px;\n  padding: 9px var(--gutter);\n  color: var(--accent);\n  background: var(--accent-soft);\n  font-size: 13px;\n}\n#runtime-progress progress { flex: 1; min-width: 110px; height: 8px; accent-color: var(--accent); }\n.work-page, .layout {\n  --gap: clamp(14px, 1.6cqi, 20px);\n  --space: clamp(15px, 1.9cqi, 24px);\n  display: grid;\n  grid-template-columns: minmax(0, 1fr);\n  gap: var(--gap);\n  padding-block: var(--space) 36px;\n}\n.page-head { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; }\n.page-head h1 { font-size: clamp(19px, 2.2cqi, 22px); letter-spacing: -.025em; }\n.page-head h1 + p { margin-top: 4px; }\n.panel-card { padding: var(--space); }\n.placeholder #new-run { margin-top: 10px; }\n.topbar, .brand, .connection, .sidebar-heading, .run-heading, .run-controls,\n.step-heading, .stage-action, .section-heading, .section-heading h2 {\n  display: flex;\n  align-items: center;\n  gap: 10px;\n}\n.topbar, .sidebar-heading, .run-heading, .step-heading, .stage-action, .section-heading {\n  justify-content: space-between;\n  flex-wrap: wrap;\n}\n.topbar {\n  padding-block: 14px 7px;\n  background: var(--card);\n}\n.brand { gap: 9px; font-size: 20px; font-weight: 740; letter-spacing: -.5px; }\n.brand-mark { width: 32px; height: 32px; }\n.brand-divider { height: 17px; width: 1px; background: var(--control); margin-inline: 3px; }\n.brand-label { font-size: 16px; font-weight: 620; letter-spacing: 0; }\n.connection {\n  gap: 9px;\n  max-width: min(55%, 520px);\n  padding: 4px 10px;\n  color: var(--blue);\n  background: color-mix(in srgb, currentColor 7%, var(--card));\n  border: 1px solid color-mix(in srgb, currentColor 16%, var(--card));\n  border-radius: 20px;\n  font-size: 12px;\n  font-weight: 550;\n}\n.connection::before, .status-pill::before {\n  content: "";\n  flex: 0 0 6px;\n  height: 6px;\n  border-radius: 50%;\n  background: currentColor;\n}\n.connection::before { box-shadow: 0 0 0 3px color-mix(in srgb, currentColor 12%, transparent); }\n.connection[data-state="connected"] { color: var(--success); }\n.connection[data-state="pending"] { color: var(--warning); }\n.connection:is([data-state="disconnected"], [data-state="none"]) { color: var(--muted); }\n.connection[data-state="error"] { color: var(--danger); }\n\n.layout {\n  grid-template-columns: clamp(246px, 22cqi, 290px) minmax(0, 1fr);\n  align-items: start;\n}\n.sidebar, .panel, .overview, .placeholder, .panel-card {\n  min-width: 0;\n  background: var(--card);\n  border: 1px solid var(--line);\n  border-radius: var(--radius);\n  box-shadow: var(--shadow);\n}\n.sidebar { overflow: hidden; position: sticky; top: 62px; }\n.sidebar-heading { gap: 8px; padding: 15px 16px; border-bottom: 1px solid var(--line); }\n.sidebar-heading h2 { font-size: 15px; }\n#new-run { min-height: 34px; padding-inline: 11px; }\n.runs {\n  max-height: clamp(155px, 100dvh - 215px, 780px);\n  overflow: auto;\n  scrollbar-width: thin;\n}\n.run-button {\n  display: grid;\n  gap: 5px;\n  width: 100%;\n  padding: 12px 16px;\n  text-align: start;\n}\n.run-button + .run-button { border-top: 1px solid var(--line); }\n.run-button strong { font-size: 13px; font-weight: 650; }\n.run-button span { font-size: 12px; color: var(--muted); }\n.run-button small, .run-id { color: var(--muted); font: 11px/1.5 var(--mono); }\n.run-button:hover { background: var(--canvas); }\n.run-button[aria-current="true"] {\n  background: var(--accent-soft);\n  box-shadow: inset 3px 0 var(--accent);\n}\n.run-button[aria-current="true"] span { color: var(--accent); font-weight: 600; }\n#runs-empty { padding: 26px 12px; text-align: center; }\n#refresh { width: 100%; min-height: 42px; border-top: 1px solid var(--line); border-radius: 0; }\n.run-button:focus-visible, #refresh:focus-visible { outline-offset: -3px; }\n.main { min-width: 0; container: detail / inline-size; }\n.placeholder {\n  display: grid;\n  justify-items: center;\n  align-content: center;\n  gap: 8px;\n  min-height: clamp(300px, 50dvh, 460px);\n  padding: 32px 18px;\n  text-align: center;\n}\n.empty-graphic { color: var(--accent); width: min(178px, 65%); margin-bottom: 8px; }\n.placeholder h2 { font-size: 18px; }\n.placeholder p { text-wrap: balance; overflow-wrap: anywhere; min-width: 0; }\n.notice, .dialog-error, #model-check {\n  padding: 11px 14px;\n  border-radius: 9px;\n  font-size: 13px;\n  color: var(--success);\n  background: color-mix(in srgb, currentColor 9%, var(--card));\n  border: 1px solid color-mix(in srgb, currentColor 25%, var(--card));\n}\n.notice { margin-bottom: var(--gap); }\n.notice[data-error="true"], .dialog-error { color: var(--danger); }\n\n#detail, .detail-grid { display: grid; gap: var(--gap); grid-template-columns: minmax(0, 1fr); }\n.overview, .panel { padding: var(--space); }\n.overview { container: overview / inline-size; }\n.run-heading { align-items: flex-start; gap: 12px; }\n.eyebrow { color: var(--accent); margin-bottom: 3px; font-size: 11px; font-weight: 650; letter-spacing: 1.3px; }\n#model { font-size: clamp(18px, 2.6cqi, 23px); letter-spacing: -.4px; }\n.run-id { margin-top: 5px; font-size: 12px; }\n.run-controls { flex-wrap: wrap; }\n.status-pill, #report-meta:not(:empty) {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  color: var(--success);\n  background: color-mix(in srgb, currentColor 9%, var(--card));\n  padding: 4px 9px;\n  border-radius: 7px;\n  font-size: 12px;\n  font-weight: 600;\n}\n.status-pill:is([data-status="queued"], [data-status="running"]) { color: var(--blue); }\n.status-pill:is([data-status="needs_human"], [data-status="paused"], [data-status="pausing"]) { color: var(--warning); }\n.status-pill:is([data-status="failed"], [data-status="interrupted"]) { color: var(--danger); }\n.status-pill:is([data-status="stopped"], [data-status="pending"]) { color: var(--muted); }\n#delete-run { color: var(--muted); min-height: 31px; padding: 5px 10px; }\n#delete-run:hover:enabled { color: var(--danger); }\n\n.stages {\n  display: grid;\n  grid-template-columns: repeat(8, minmax(0, 1fr));\n  row-gap: 8px;\n  margin: 20px 0 14px;\n}\n.stage { color: var(--muted); --track: var(--line); }\n.stage.done { color: var(--success); --track: color-mix(in srgb, var(--success) 45%, var(--line)); }\n.stage.current { color: var(--warning); --track: var(--line); }\n.stage.running { color: var(--blue); }\n.stage button {\n  position: relative;\n  display: grid;\n  justify-items: center;\n  width: 100%;\n  gap: 5px;\n  padding: 8px 0 10px;\n  border-radius: 9px;\n  font-size: 12px;\n  font-weight: 550;\n}\n.stage + .stage button::before {\n  content: "";\n  position: absolute;\n  top: 21px;\n  left: calc(-50% + 18px);\n  right: calc(50% + 18px);\n  height: 2px;\n  background: var(--track);\n  pointer-events: none;\n}\n.stage strong {\n  display: grid;\n  place-items: center;\n  width: 28px;\n  height: 28px;\n  background: var(--canvas);\n  border: 1px solid var(--line);\n  border-radius: 50%;\n  font: 600 12px var(--mono);\n}\n.stage.done strong { background: color-mix(in srgb, currentColor 10%, var(--card)); border-color: transparent; }\n.stage.current strong { background: var(--card); border: 2px solid currentColor; }\n.stage button:hover { background: var(--canvas); }\n.stage button[aria-pressed="true"] {\n  background: color-mix(in srgb, currentColor 8%, var(--card));\n  box-shadow: inset 0 -2px currentColor;\n  font-weight: 650;\n}\n.stage-detail {\n  padding: 14px 17px;\n  border-radius: 11px;\n  background: color-mix(in srgb, var(--canvas) 70%, var(--card));\n}\n.step-heading { padding-bottom: 10px; border-bottom: 1px solid var(--line); gap: 5px 14px; }\n.step-heading span, .step-list small { font-size: 12px; }\n.step-heading span, .step-list { color: var(--muted); }\n.step-heading.completed span, .step-list .saved > small { color: var(--success); }\n.step-list { display: grid; gap: 10px; margin-top: 12px; font-size: 13px; }\n.step-list li {\n  display: grid;\n  grid-template-columns: 21px minmax(0, 1fr) fit-content(40%);\n  gap: 5px 10px;\n  align-items: center;\n}\n.step-list li > span:first-child {\n  text-align: center;\n  background: var(--line);\n  border-radius: 50%;\n  font-size: 11px;\n  font-weight: 650;\n  line-height: 21px;\n}\n.step-list li > small { text-align: end; }\n.step-list .saved > span:first-child { background: color-mix(in srgb, var(--success) 10%, var(--card)); color: var(--success); }\n.step-list .next { color: var(--blue); font-weight: 600; }\n.step-list .next > span:first-child { background: var(--blue); color: var(--card); }\n.dev-detail {\n  grid-column: 2 / -1;\n  display: grid;\n  gap: 4px;\n  padding: 10px 12px;\n  background: var(--card);\n  border-radius: 8px;\n  color: var(--muted);\n  font-size: 12px;\n  font-weight: 400;\n}\n.dev-reason, #optimization-note.dev-reason { color: var(--warning); }\n#model-check[data-state="error"] { color: var(--danger); }\n.stage-action { margin-top: 16px; gap: 12px; }\n.stage-action p { flex: 1 1 240px; color: var(--muted); font-size: 13px; }\n#start-stage { max-width: 100%; }\n#automation :is(fieldset, details) { min-width: 0; }\n#automation-phase:not(.dev-reason) { color: var(--accent); }\n#automation-rules p { padding: 0 12px 10px; }\n#experiments .diagnostic { white-space: pre-wrap; overflow-wrap: anywhere; unicode-bidi: isolate; }\n#automation :is(details, .dev-reason:not(:empty), #automation-detail:not(:empty)) { margin-top: 10px; }\n#automation details { border: 1px solid var(--line); border-radius: 9px; }\n#automation summary { padding: 9px 12px; cursor: pointer; font: 600 13px/1.6 var(--mono); }\n#automation pre {\n  margin: 0;\n  padding: 12px;\n  max-height: min(55dvh, 460px);\n  background: var(--canvas);\n  overflow: auto;\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n  font: 12px/1.65 var(--mono);\n  tab-size: 4;\n  unicode-bidi: isolate;\n}\n#automation h3 { margin: 16px 0 4px; font-size: 14px; }\n#attempt-list article { padding: 12px 0; border-top: 1px solid var(--line); overflow-wrap: anywhere; }\n#attempt-list { margin-top: 10px; }\n#attempt-list .run-id { user-select: all; }\n#attempt-list details > div { padding: 0 12px 12px; }\n#patch-hash:not(:empty) { margin-top: 12px; user-select: all; }\n.patch-consent {\n  display: flex;\n  align-items: flex-start;\n  gap: 8px;\n  padding: 10px;\n  margin-top: 12px;\n  border-radius: 8px;\n  background: var(--canvas);\n  cursor: pointer;\n  font-size: 13px;\n}\n.patch-consent input { flex: none; margin: 4px 0 0; accent-color: var(--accent); }\n.patch-consent:has(:checked) { background: var(--accent-soft); }\n.capture-consent {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr);\n  gap: 6px;\n  margin-top: 12px;\n  padding: 12px;\n  background: var(--canvas);\n  border: 1px solid var(--line);\n  border-radius: 9px;\n}\n.capture-consent label { font-size: 13px; font-weight: 600; }\n.capture-consent select { max-width: 340px; }\n.capture-consent small { font-size: 12px; color: var(--muted); }\n.capture-consent:has(option[value=on_demand]:checked) { background: var(--accent-soft); border-color: var(--accent); }\n.spec-label .capture-activity, .capture-outcome { color: var(--accent); }\n.capture-history { margin-top: 16px; font-size: 13px; }\n.capture-history > p { margin-top: 4px; font-size: 12px; }\n.capture-history details { margin-top: 9px; border: 1px solid var(--line); border-radius: 9px; min-width: 0; }\n.capture-history summary { padding: 9px 12px; font-weight: 600; cursor: pointer; }\n.capture-history details > div { padding: 0 12px 10px; }\n.capture-history details p:not(:empty) { margin-top: 4px; }\n.capture-history .diagnostic { white-space: pre-wrap; unicode-bidi: isolate; }\n.capture-stats { max-height: min(36dvh, 320px); overflow: auto; scrollbar-width: thin; }\n.capture-stats p { background: var(--canvas); border-radius: 6px; padding: 8px; white-space: pre-line; font-size: 12px; }\n.capture-summary:not(:empty), #task-managed { margin-top: 10px; padding: 9px 11px; border-radius: 8px; background: var(--accent-soft); color: var(--accent); font-size: 12px; }\n#run-policy:not(:empty) { margin-top: 6px; }\n#reject-patch { color: var(--danger); }\n\n.detail-grid { grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); }\n.section-heading { margin-bottom: 14px; }\n.section-heading h2 { gap: 8px; }\n.section-heading .icon { color: var(--accent); width: 18px; height: 18px; }\n.measurements { container: report / inline-size; }\n.summary {\n  display: grid;\n  grid-template-columns: 1fr .8fr 1.4fr;\n  gap: 8px;\n  margin-bottom: 16px;\n}\n.summary div { min-width: 0; padding: 12px; border: 1px solid var(--line); border-radius: 8px; }\n.summary div:first-child { background: var(--accent-soft); border-color: transparent; color: var(--accent); }\n.summary span, .secondary dt { color: var(--muted); font-size: 12px; }\n.summary strong { display: block; margin-top: 3px; font-size: clamp(15px, 3.6cqi, 20px); letter-spacing: -.025em; }\ntable { width: 100%; border-spacing: 0; font-size: 13px; }\nth, td { padding: 10px; text-align: end; border-bottom: 1px solid var(--line); }\nth { font-weight: 550; }\nth:first-child { text-align: start; }\nthead th { background: var(--canvas); font-size: 12px; color: var(--muted); }\nthead th:first-child { border-radius: 8px 0 0 0; }\nthead th:last-child { border-radius: 0 8px 0 0; }\ntbody tr:last-child > * { border-bottom: 0; }\ntbody tr:hover { background: color-mix(in srgb, var(--accent-soft) 50%, var(--card)); }\n.secondary dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(195px, 100%), 1fr)); gap: 16px 24px; }\n.secondary dd { margin-top: 4px; font-size: 13px; font-weight: 600; }\n.delivery { display: flex; flex-wrap: wrap; gap: 8px; }\n.secondary dl:not(:empty) + .delivery:has(a:not([hidden])) { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--line); }\n.delivery a { background: var(--accent-soft); }\n.delivery a:hover { text-decoration: underline; }\n\n#review-form fieldset {\n  display: grid;\n  grid-template-columns: repeat(auto-fit, minmax(min(90px, 100%), 1fr));\n  gap: 6px;\n  min-width: 0;\n  margin-top: 12px;\n}\n.decision {\n  display: flex;\n  justify-content: center;\n  align-items: center;\n  gap: 6px;\n  padding: 8px;\n  border: 1px solid var(--line);\n  border-radius: 8px;\n  font-size: 12px;\n  cursor: pointer;\n}\n.decision:hover, .decision:has(input:checked) { border-color: var(--accent); }\n.decision:has(input:checked) { background: var(--accent-soft); color: var(--accent); font-weight: 600; }\ninput[type="radio"] { margin: 0; accent-color: var(--accent); cursor: pointer; }\n.field { display: block; margin: 16px 0 6px; font-size: 13px; font-weight: 600; }\n:where(input:not([type=radio], [type=checkbox], [type=file]), select, textarea) {\n  color: var(--text);\n  display: block;\n  min-width: 0;\n  min-height: 36px;\n  width: 100%;\n  padding: 7px 10px;\n  background: var(--card);\n  border: 1px solid var(--control);\n  border-radius: 7px;\n  font-size: 13px;\n  font-weight: 400;\n  line-height: 1.5;\n  transition: border-color .14s, box-shadow .14s;\n}\n:is(input, textarea)::placeholder { color: color-mix(in srgb, var(--muted) 77%, var(--card)); opacity: 1; }\n:is(input, select, textarea):enabled:hover { border-color: color-mix(in srgb, var(--muted) 55%, var(--line)); }\n:is(input:not([type=radio], [type=checkbox], [type=file]), select, textarea):focus-visible {\n  outline: 2px solid transparent;\n  border-color: var(--accent);\n  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 14%, transparent);\n}\n#create-model-path, #task-model-path { font-family: var(--mono); }\ntextarea { resize: vertical; min-height: 82px; }\ntextarea::placeholder { color: var(--muted); }\n.form-footer, .dialog-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 14px; }\ndialog {\n  width: min(440px, 100vw - 28px);\n  max-height: calc(100dvh - 32px);\n  padding: 0;\n  border: 1px solid var(--line);\n  border-radius: 14px;\n  color: var(--text);\n  background: var(--card);\n  box-shadow: 0 22px 72px #07162540;\n}\ndialog::backdrop { background: #0f172a5c; backdrop-filter: blur(3px); }\n.report-dialog { width: min(880px, 92vw); padding: 20px; }\n.report-dialog pre { white-space: pre-wrap; overflow-wrap: anywhere; font: 13px/1.75 var(--mono); }\n.report-actions { display: flex; gap: 12px; justify-content: flex-end; position: sticky; top: 0; background: var(--card); padding-bottom: 12px; }\n#create-form { padding: 22px clamp(16px, 5vw, 24px) 0; }\n#create-form fieldset, .optimization-limits label { min-width: 0; }\n.optimization-limits { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }\n.experiment-target { display: grid; grid-template-columns: minmax(0, 1fr) minmax(84px, 24%); gap: 12px; }\n.experiment-target > div { min-width: 0; }\n#create-dialog { width: min(560px, 100vw - 28px); }\n#optimization-title { margin-top: 16px; border-top: 1px solid var(--line); padding-top: 14px; }\n#optimization-note { margin-top: 5px; }\n#optimization-setup { margin-top: 6px; }\n#create-title { font-size: 19px; }\ndialog p { margin-top: 12px; }\n.dialog-actions {\n  position: sticky;\n  bottom: 0;\n  margin-top: 20px;\n  padding-block: 16px 20px;\n  border-top: 1px solid var(--line);\n  background: var(--card);\n}\n.dialog-actions button { min-width: 82px; }\n\n@media (max-height: 800px) {\n  .work-page, .layout { --gap: 14px; --space: 16px; }\n  .topbar { padding-block: 10px 4px; }\n  #navigation button { min-height: 42px; }\n}\n@container paa (max-width: 965px) {\n  #navigation { gap: 8px; justify-content: space-between; }\n  #navigation button:last-child { margin-inline-start: 0; }\n  #navigation button span { display: none; }\n}\n@container paa (max-width: 805px) {\n  #navigation .icon { display: none; }\n}\n@container paa (max-width: 780px) {\n  .topbar { padding-block: 12px 6px; }\n  .sidebar { position: static; }\n  .layout { grid-template-columns: minmax(0, 1fr); }\n  .sidebar-heading { padding: 10px 14px; }\n  .runs { max-height: 168px; }\n  .run-button { padding: 9px 14px; }\n  #runs-empty { padding: 12px; }\n  #refresh { min-height: 36px; }\n  .placeholder { min-height: 245px; }\n}\n@container paa (max-width: 650px) {\n  #navigation {\n    position: static;\n    display: grid;\n    grid-template-columns: repeat(4, minmax(0, 1fr));\n    gap: 2px;\n    padding-block: 6px;\n  }\n  #navigation button { font-size: 12px; min-height: 36px; border-radius: 6px; }\n  #navigation button[aria-current="page"] { background: var(--accent-soft); }\n  #navigation [aria-current="page"]::after { display: none; }\n  #notice { top: 4px; }\n  .topbar { gap: 6px; }\n  .brand { gap: 7px; font-size: 18px; }\n  .brand-mark { width: 27px; height: 27px; }\n  .brand-label { font-size: 14px; }\n  .connection { max-width: 100%; padding: 3px 8px; font-size: 11px; }\n}\n@container paa (max-width: 490px) {\n  .brand-label, .brand-divider { display: none; }\n  .connection { border-radius: 7px; max-width: calc(100% - 90px); }\n}\n@media (prefers-reduced-motion: reduce) {\n  button, input, select, textarea { transition: none; }\n}\n@container detail (max-width: 750px) {\n  .detail-grid { grid-template-columns: minmax(0, 1fr); }\n}\n@container overview (max-width: 650px) {\n  .stages { grid-template-columns: repeat(4, minmax(0, 1fr)); margin-top: 14px; }\n  .stage:nth-child(4n + 1) button::before { display: none; }\n}\n@container overview (max-width: 460px) {\n  .stage-detail { padding: 12px; }\n  .step-list li { grid-template-columns: 21px minmax(0, 1fr) fit-content(30%); column-gap: 7px; }\n  .stage-action { align-items: stretch; flex-direction: column; }\n  .stage-action p { flex: auto; }\n}\n@container overview (max-width: 285px) {\n  .stages { grid-template-columns: repeat(2, minmax(0, 1fr)); }\n  .stage:nth-child(odd) button::before { display: none; }\n  .step-list li { grid-template-columns: 21px minmax(0, 1fr); }\n  .step-list li > small { grid-column: 2; text-align: start; }\n}\n@container report (max-width: 410px) {\n  .summary div { padding: 8px; }\n  th, td { padding: 8px 5px; font-size: 12px; }\n}\n@container report (max-width: 335px) {\n  .summary { grid-template-columns: repeat(2, minmax(0, 1fr)); }\n  .summary div:last-child { grid-column: 1 / -1; }\n}\n@media (forced-colors: active) {\n  .run-button[aria-current="true"], .stage button[aria-pressed="true"] { outline: 2px solid Highlight; outline-offset: -3px; }\n}\n';

// src/server-view.css
var server_view_default = '.server-view { display: flex; flex: 1; min-width: 0; flex-direction: column; gap: var(--gap); }\n.server-view .studio-scene { text-align: center; }\n.server-current { max-width: 100%; }\n.server-current > span { color: var(--blue); font-size: 12px; font-weight: 600; letter-spacing: .08em; }\n.server-current h2 { margin-top: 6px; font-size: clamp(17px, 1.75cqi, 23px); }\n.server-current [data-root] { margin-top: 4px; }\n.server-wiring { color: var(--blue); font-size: 17px; }\n.server-wiring text { fill: var(--text); font-weight: 600; }\n.server-wiring text + text { fill: currentColor; font-size: 15px; font-weight: 500; }\n.server-wiring .wire-icon { fill: none; stroke: currentColor; stroke-width: 1.5; }\n.server-wiring .wire-base { stroke: var(--muted); stroke-width: 2; stroke-dasharray: 4 5; }\n.server-wiring .wire-stream { display: none; stroke: currentColor; stroke-width: 3; stroke-dasharray: 18 200; }\n.server-wiring [data-state="passed"] .wire-stream { display: inline; animation: wire-stream 2s linear infinite; }\n@keyframes wire-stream { to { stroke-dashoffset: -218; } }\n.server-view [data-state=""] { color: var(--blue); }\n.server-view [data-state="passed"] { color: var(--green); }\n.server-view [data-state="inherit"] { color: var(--violet); }\n.server-view :is([data-state="warning"], [data-state="pending"], .server-limit) { color: var(--gold); }\n.server-view :is([data-state="failed"], [data-error="true"]) { color: var(--red); }\n.server-view .studio-pane { container: wiring / inline-size; }\n.server-editor, .server-editor fieldset { min-width: 0; }\n.server-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }\n.server-editor [data-action="back"] { padding: 4px; min-height: 28px; }\n.server-editor [data-draft] { margin-inline-start: auto; }\n.server-step, .server-editor [data-ssh], .server-fields, .server-editor [data-summary] footer {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr);\n  gap: 14px;\n}\n.server-step { margin-top: 16px; animation: server-enter .23s ease-out; }\n@keyframes server-enter { from { opacity: .45; transform: translateX(12px); } }\n.server-modes {\n  display: grid;\n  grid-template-columns: repeat(2, minmax(0, 1fr));\n  gap: 4px;\n  padding: 4px;\n  background: var(--canvas);\n  border: 1px solid var(--line);\n  border-radius: 11px;\n}\n.server-modes label {\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  gap: 6px;\n  padding: 7px 5px;\n  text-align: center;\n  border: 1px solid transparent;\n  border-radius: 8px;\n  font-size: 13px;\n  color: var(--soft);\n  cursor: pointer;\n}\n.server-modes label:has(:checked) {\n  background: var(--card);\n  border-color: var(--line);\n  color: var(--blue);\n  box-shadow: var(--shadow);\n  font-weight: 600;\n}\n.server-modes input { margin: 0; flex: none; accent-color: var(--blue); }\n.server-editor .server-link {\n  display: grid;\n  grid-template-columns: 34px minmax(0, 1fr) auto 16px;\n  gap: 10px;\n  align-items: center;\n  text-align: start;\n  padding: 12px;\n  border: 1px solid var(--line);\n  border-radius: 12px;\n  background: var(--frost);\n}\n.server-editor .server-link:enabled:hover { background: var(--accent-soft); border-color: var(--blue); }\n.server-link strong { font-size: 14px; color: var(--text); }\n.server-link small { max-width: 8em; font-size: 12px; }\n.server-link [data-target] {\n  display: block;\n  overflow: hidden;\n  white-space: nowrap;\n  text-overflow: ellipsis;\n  font: 12px/1.6 var(--mono);\n  color: var(--muted);\n}\n.server-tile {\n  display: grid;\n  place-items: center;\n  aspect-ratio: 1;\n  font: 600 13px var(--mono);\n  border-radius: 9px;\n  background: color-mix(in srgb, currentColor 12%, transparent);\n}\n.server-editor [data-summary] footer, .server-actions { padding-top: 14px; border-top: 1px solid var(--line); }\n.server-editor [data-summary] .server-row { justify-content: space-between; }\n.server-actions { margin-top: 14px; justify-content: flex-end; }\n.server-actions [data-action="draft"] { margin-inline-end: auto; }\n.server-editor .server-login { grid-template-columns: minmax(0, 1fr) 90px; }\n.server-wide { grid-column: 1 / -1; }\n.server-fields .field { margin: 0; min-width: 0; }\n.server-fields input { margin-top: 5px; font-family: var(--mono); }\n.server-editor summary { color: var(--blue); font-size: 13px; cursor: pointer; }\n.server-editor details p { margin-top: 8px; }\n.server-limit, .server-view [role="status"] { font-size: 13px; }\n.server-view [role="status"]:empty { display: none; }\n.server-view ul { list-style: none; margin: 0; padding: 0; }\n.server-view li {\n  display: grid;\n  grid-template-columns: auto minmax(0, 1fr);\n  gap: 4px 9px;\n  align-items: baseline;\n  padding: 9px 12px;\n  border-radius: 9px;\n  background: var(--canvas);\n  color: var(--text);\n}\n.server-view li + li { margin-top: 6px; }\n.server-view li .muted { grid-column: 1 / -1; }\n.server-view [data-feedback] {\n  padding: 10px 14px;\n  background: var(--canvas);\n  border: 1px solid var(--line);\n  border-radius: 10px;\n  color: var(--blue);\n}\n@container wiring (max-width: 360px) {\n  .server-editor .server-link { gap: 4px 10px; grid-template-columns: 34px minmax(0, 1fr) 16px; }\n  .server-link small { grid-column: 2; max-width: none; }\n  .server-link :is(.server-tile, .icon) { grid-row: 1 / 3; }\n  .server-link .icon { grid-column: 3; }\n  .server-actions button { padding-inline: 8px; }\n}\n@container paa (max-width: 800px) {\n  .server-wiring { max-width: 570px; }\n  .server-wiring text, .server-wiring text + text { font-size: 19px; }\n}\n';

// src/task-view.css
var task_view_default = `.task-view {
  container: tasks / inline-size;
  flex: 1 0 auto;
  display: flex;
  flex-direction: column;
  gap: var(--gap);
  min-width: 0;
}
.task-view .notice, .task-view .page-head { margin: 0; }
.task-view .page-head > div:first-child { flex: 1 1 380px; }
.task-line, .task-actions, #task-facts { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.task-line { justify-content: space-between; }
.task-line > :first-child { min-width: 0; }
#task-offline p { flex: 1 1 260px; }
#task-versions { justify-content: flex-start; }
#task-release { width: min(100%, 270px); }
#task-readonly, #task-busy, #task-development { color: var(--gold); }
#task-busy { margin-top: calc(6px - var(--gap)); }

.task-view [data-status] { --task-state: var(--muted); }
.task-view :is([data-status="running"], [data-status="queued"]) { --task-state: var(--blue); }
.task-view [data-status="needs_human"] { --task-state: var(--gold); }
.task-view [data-status="failed"] { --task-state: var(--red); }
.task-view [data-status="succeeded"] { --task-state: var(--green); }
.task-view [data-status="succeeded_no_gain"] { --task-state: var(--violet); }
.task-placeholder { max-width: 38ch; text-wrap: balance; padding-block: 48px; }
.task-placeholder:has(#task-empty[hidden]) { display: none; }
.task-placeholder svg { width: 50px; height: 50px; color: var(--muted); stroke-width: 1.1; margin-bottom: 12px; }
.task-hint { margin-top: 18px; font-size: 12px; }
#task-dial { width: min(100%, 740px); }
#task-name { font-size: 18px; }
#task-id { margin-top: 4px; font-size: 12px; }
.task-gauge {
  width: min(100%, clamp(270px, 48dvh, 490px));
  container: task-gauge / inline-size;
  margin: 6px auto 12px;
  position: relative;
  color: var(--task-state);
}
.task-gauge svg { display: block; width: 100%; }
.task-arc {
  stroke-dasharray: 100;
  stroke-dashoffset: var(--task-remaining);
  transition: stroke-dashoffset .65s ease-out;
  animation: task-sweep .75s ease-out;
}
.task-glow { opacity: .5; filter: blur(5px); }
.task-live[data-status="running"] .task-orbit { animation: task-orbit 36s linear infinite; }
.task-live[data-status="needs_human"] .task-orbit { animation: task-pulse 3s ease-in-out infinite; }
@keyframes task-sweep { from { stroke-dashoffset: 100; } }
@keyframes task-orbit { to { transform: rotate(360deg); } }
@keyframes task-pulse { 50% { opacity: .24; } }
.task-readout {
  position: absolute;
  inset: 21% 24%;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2.5cqi;
  font-size: clamp(12px, 4cqi, 19px);
  line-height: 1.25;
  text-wrap: balance;
}
#task-percent { font-weight: 600; color: var(--text); font-size: 13cqi; letter-spacing: -.04em; line-height: 1.1; }
#task-stage { font-size: clamp(12px, 3.7cqi, 17px); color: var(--soft); }
#task-stages { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); font-size: clamp(12px, 1.8cqi, 14px); }
#task-stages li { position: relative; padding: 26px 4px 0; color: var(--muted); line-height: 1.4; text-wrap: balance; }
#task-stages li::before {
  content: '';
  position: absolute;
  top: 4px;
  left: calc(50% - 5px);
  width: 10px;
  height: 10px;
  border: 1px solid currentColor;
  border-radius: 50%;
  background: var(--canvas);
}
#task-stages li:not(:last-child)::after {
  content: '';
  position: absolute;
  top: 9px;
  left: calc(50% + 10px);
  width: calc(100% - 20px);
  border-top: 1px dashed currentColor;
  opacity: .65;
}
#task-stages li:has(~ [aria-current]) { color: var(--blue); }
#task-stages li[aria-current] { color: var(--task-state); font-weight: 650; }
#task-stages li[aria-current]::before { transform: scale(1.5); background: currentColor; box-shadow: 0 0 9px color-mix(in srgb, currentColor 45%, transparent); }

.task-sidebar { container: task-sidebar / inline-size; }
#task-count { font-size: 12px; }
#task-list { display: grid; gap: 9px; max-height: 299px; overflow: auto; scrollbar-width: thin; }
#task-list:empty { display: none; }
#task-list button {
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 3px 8px;
  align-items: center;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 11px;
  background: var(--canvas);
}
#task-list button:hover, #task-list [aria-current="true"] { background: var(--accent-soft); border-color: var(--accent); }
#task-list button:focus-visible { outline-offset: -3px; }
#task-list .studio-badge { justify-self: end; color: var(--task-state); max-width: 15ch; text-align: center; line-height: 1.3; }
#task-list .studio-badge::before { flex-shrink: 0; }
#task-list button span:not(.studio-badge) { grid-column: 1 / -1; font-weight: 400; color: var(--muted); }
#task-list time { font-size: 11px; text-align: end; color: var(--muted); }
#task-detail { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; padding-top: 14px; border-top: 1px solid var(--line); }
#task-facts { gap: 12px 22px; font-size: 13px; }
#task-facts dt { color: var(--muted); font-size: 12px; }
#task-facts dd { font-weight: 550; margin-top: 2px; }
#task-reason, #task-review-reason { white-space: pre-wrap; font-size: 13px; }
#task-captures { margin-top: 0; }
.task-controls:not(:has(button:not([hidden]))) { display: none; }
#task-cancel { color: var(--red); padding-inline: 0; margin-right: auto; }
#task-open-report { padding-inline: 4px; }

.task-view .studio-detail.task-sheet { padding: 0; overflow: hidden; }
.task-sheet[open], .task-sheet form { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.task-sheet-head, .task-sheet-body, .task-sheet footer { padding: 19px 22px; }
.task-sheet-head { border-bottom: 1px solid var(--line); }
.task-sheet-head button { padding: 7px; }
.task-sheet-head .icon { width: 20px; height: 20px; }
.task-sheet-body, .task-inputs, #task-report { display: grid; grid-template-columns: minmax(0, 1fr); gap: 17px; }
.task-sheet-body { flex: 1; overflow: auto; align-content: start; overscroll-behavior: contain; }
.task-sheet footer { border-top: 1px solid var(--line); max-height: 42%; overflow: auto; }
.task-view dialog .task-actions { justify-content: flex-end; }
.task-sheet footer p:not(:empty) ~ .task-actions { margin-top: 12px; }
.task-sheet p, #task-create .capture-consent { margin-top: 0; }
.task-sheet p:empty { display: none; }
.task-sheet .dialog-error { white-space: pre-wrap; }
.task-sheet .dialog-error:not(:empty) { margin-top: 8px; }
.task-sheet .capture-consent select { max-width: none; }
.task-view .task-sheet code { display: inline; color: inherit; }
.task-identity { font-weight: 600; white-space: pre-wrap; }
.task-inputs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.task-inputs label:first-child, #task-path-field { grid-column: 1 / -1; }
.task-view label { display: grid; align-content: start; gap: 6px; min-width: 0; }
.task-view .field { margin: 0; font-size: 13px; font-weight: 550; color: var(--text); }
#task-check[data-state="ready"] { color: var(--green); }
#task-check[data-state="error"] { color: var(--red); }
#task-cancel-dialog { padding: 22px; background: var(--sheet); }
#task-cancel-dialog > * + * { margin-top: 16px; }
.task-view #task-confirm-cancel { background: #ba3348; }
#task-report-summary { font-size: 13px; color: var(--muted); }
#task-progress {
  display: block;
  appearance: none;
  width: 100%;
  height: 7px;
  margin: 8px 0 0;
  background: var(--line);
  border: none;
  border-radius: 6px;
  overflow: hidden;
  accent-color: var(--accent);
}
#task-progress::-webkit-progress-bar { background: transparent; }
#task-progress::-webkit-progress-value { background: linear-gradient(90deg, #4686ff, #59d9db); border-radius: inherit; }
#task-progress::-moz-progress-bar { background: var(--accent); border-radius: inherit; }
#task-report p { font-size: 13px; color: var(--muted); }
#task-report caption { text-align: start; font-weight: 600; margin-bottom: 6px; }
#task-report-note { white-space: pre-wrap; }
@container tasks (max-width: 980px) {
  #task-stages { grid-template-columns: repeat(3, minmax(0, 1fr)); row-gap: 14px; }
  #task-stages li:nth-child(3)::after { display: none; }
}
@container tasks (max-width: 475px) {
  .task-view .page-head .task-actions { width: 100%; }
  .task-view .page-head button { flex: 1 1 auto; }
  #task-list { max-height: 224px; }
  .task-sheet-head, .task-sheet-body, .task-sheet footer { padding: 16px; }
}
@container task-sidebar (max-width: 285px) {
  #task-list button { grid-template-columns: minmax(0, 1fr); }
  #task-list .studio-badge, #task-list time { justify-self: start; max-width: 100%; }
}
`;

// src/resources.css
var resources_default = ".resource-heading, .resource-pager, .resource-open { display: flex; align-items: center; gap: 6px 12px; }\n.resource-heading { flex-wrap: wrap; }\n.resource-heading :is(h2,h3), .resource-open strong { margin-inline-end: auto; }\n.resource-heading .text-button { min-height: 28px; padding: 3px; }\n.resource-heading [role=status] { font-size: 12px; }\n.resource-inventory { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: center; gap: 14px; width: 100%; }\n.resource-counts {\n  width: min(100%, 500px);\n  display: grid;\n  grid-template-columns: repeat(3, minmax(0, 1fr));\n  color: var(--soft);\n  font-size: 13px;\n}\n.resource-counts > div { padding-inline: 8px; }\n.resource-counts > div + div { border-inline-start: 1px solid var(--control); }\n.resource-counts strong { display: block; margin-top: 5px; font: 600 26px/1.3 var(--mono); color: var(--text); }\n.resource-counts > div:last-child strong { color: var(--green); }\n.resource-inventory details { width: min(100%, 560px); }\n.resource-inventory summary { color: var(--accent); font-size: 13px; cursor: pointer; }\n.resource-inventory details p { margin-top: 14px; }\n.resource-stack { display: flex; flex-direction: column; align-items: center; width: min(98%, 680px, 76dvh); padding-block: 16px 6px; }\n.resource-board {\n  --board: var(--muted);\n  position: relative;\n  display: flex;\n  width: 95%;\n  align-items: center;\n  isolation: isolate;\n  color: var(--board);\n  transition: transform .38s cubic-bezier(.22,.8,.18,1), opacity .3s;\n}\n.resource-board + .resource-board { margin-top: -10%; }\n.resource-board:first-child { z-index: 4; }\n.resource-board:nth-child(2) { z-index: 3; }\n.resource-board:nth-child(3) { z-index: 2; }\n.resource-board[data-tone=ready] { --board: var(--green); }\n.resource-board[data-tone=busy] { --board: var(--gold); }\n.resource-board[data-tone=reserved] { --board: var(--violet); }\n.resource-board svg { width: 78%; height: auto; pointer-events: none; }\n.resource-board > span {\n  display: grid;\n  justify-items: start;\n  gap: 2px;\n  width: 22%;\n  padding: 7px 10px;\n  background: var(--glass);\n  border: 1px solid var(--board);\n  border-radius: 10px;\n  font: 600 14px var(--mono);\n}\n.resource-board b { color: var(--text); }\n.resource-board small { font: 500 12px/1.5 system-ui, sans-serif; }\n.resource-board[aria-pressed=false] svg { opacity: .72; }\n.resource-board:hover { transform: translate(-1%, -3%); }\n.resource-board[aria-pressed=true] { transform: translate(-3%, -6%); filter: drop-shadow(0 6px 11px color-mix(in srgb, var(--board) 24%, transparent)); }\n.resource-board[aria-pressed=true] > span { box-shadow: inset 0 0 0 1px var(--board); }\n.gpu-scan { opacity: 0; }\n.resource-board[aria-pressed=true] .gpu-scan { animation: gpu-scan 4s ease-in-out infinite; }\n@keyframes gpu-scan { 0%, 70%, 100% { opacity: 0; } 14%, 54% { opacity: .75; } 70%, 100% { transform: translateY(94px); } }\n#gpu-details:empty { display: none; }\n.resource-gpu { border-bottom: 1px solid var(--line); padding-bottom: 18px; }\n.resource-facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 12px; margin-top: 16px; }\n.resource-facts dt { font-size: 12px; color: var(--muted); }\n.resource-facts dd { font-size: 13px; font-weight: 550; margin-top: 2px; }\n.resource-id { margin-top: 8px; font: 12px/1.5 var(--mono); color: var(--muted); }\n.resource-index { color: var(--accent); font: 600 13px var(--mono); }\n.resource-state { color: var(--green); font-size: 13px; font-weight: 550; }\n.resource-state::before { content: ''; display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-inline-end: 6px; background: currentColor; vertical-align: 2px; }\n.resource-metrics { display: grid; gap: 12px; margin-top: 14px; }\n.resource-usage { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 6px; color: var(--muted); font-size: 13px; }\n.resource-usage strong { font: 600 13px var(--mono); color: var(--text); }\n.resource-usage progress { appearance: none; width: 100%; height: 6px; border: 0; border-radius: 4px; background: var(--line); }\n.resource-usage progress::-webkit-progress-bar { background: transparent; }\n.resource-usage progress::-webkit-progress-value { background: linear-gradient(90deg, #4686ff, #59d9db); border-radius: 4px; }\n.resource-usage progress::-moz-progress-bar { background: var(--accent); border-radius: 4px; }\n.resource-warning { color: var(--gold); }\n.resource-gpu > .resource-warning { margin-top: 10px; font-size: 13px; }\n.resource-models { display: grid; grid-template-columns: minmax(0, 1fr); gap: 9px; }\n.resource-models .muted { margin-top: 6px; font-size: 12px; }\n.resource-open {\n  text-align: start;\n  width: 100%;\n  background: var(--card);\n  border: 1px solid var(--line);\n  border-radius: 11px;\n  padding: 11px;\n  font-size: 13px;\n}\n.resource-open:hover { background: var(--accent-soft); border-color: var(--blue); }\n.resource-open svg { color: var(--blue); flex: none; }\n.resource-open small { color: var(--soft); }\n.resource-detail :is(button, .muted) { margin-top: 22px; display: inline-flex; }\n@container paa (max-width: 1020px) {\n  .resource-board > span { font-size: 12px; padding: 5px; }\n  .resource-board small { font-size: 11px; }\n  .resource-counts strong { font-size: 21px; }\n}\n@container paa (max-width: 490px) {\n  .resource-board + .resource-board { margin-top: -5%; }\n  .resource-board svg { width: 72%; }\n  .resource-board > span { width: 28%; }\n}\n";

// src/setup-view.css
var setup_view_default = ".setup-view {\n  --studio-blue: var(--blue);\n  --studio-purple: var(--violet);\n  --studio-bg: var(--canvas);\n  --ease: cubic-bezier(.22,.75,.18,1);\n  --drawer: min(100%, clamp(390px, 33cqi, 484px));\n  position: relative;\n  isolation: isolate;\n  flex: 1;\n  min-width: 0;\n  display: flex;\n  overflow: clip;\n  background: var(--canvas);\n}\n.setup-desk {\n  container: desk / inline-size;\n  position: relative;\n  isolation: isolate;\n  flex: 1;\n  min-width: 0;\n  overflow: auto;\n  scrollbar-width: thin;\n  background: radial-gradient(ellipse at 50% 46%, var(--glow), transparent 66%);\n  transition: margin-right .4s var(--ease);\n}\n.setup-desk::before {\n  content: '';\n  position: absolute;\n  inset: 0;\n  z-index: -1;\n  background: radial-gradient(var(--grid-line) .85px, transparent 1px) center/22px 22px;\n  mask-image: linear-gradient(transparent, black 30%, black 72%, transparent);\n}\n.setup-layout {\n  display: flex;\n  flex-direction: column;\n  height: 100%;\n  min-height: 530px;\n  max-width: 1660px;\n  margin: auto;\n  padding: clamp(18px, 3.5vh, 38px) 3.5cqw clamp(16px, 3vh, 36px);\n}\n.setup-head, .setup-actions, .setup-row, .setup-view .node-head {\n  display: flex;\n  align-items: center;\n  gap: 9px;\n}\n.setup-actions, .setup-row { flex-wrap: wrap; }\n.setup-head, .setup-view .node-head { justify-content: space-between; }\n.setup-identity { min-width: 0; }\n.setup-identity .setup-row { gap: 5px 12px; }\n.setup-identity h1 {\n  font-size: clamp(22px, 2.3cqw, 32px);\n  letter-spacing: -.02em;\n  max-width: 45cqw;\n  overflow: hidden;\n  white-space: nowrap;\n  text-overflow: ellipsis;\n}\n.setup-identity p { margin-top: 5px; }\n.setup-view [data-state-badge] {\n  font-size: 12px;\n  padding: 3px 10px;\n  border-radius: 20px;\n  background: color-mix(in srgb, currentColor 7%, transparent);\n  border: 1px solid color-mix(in srgb, currentColor 22%, transparent);\n  color: var(--muted);\n}\n.setup-view [data-state-badge]::before, .node-head span::before {\n  content: '';\n  display: inline-block;\n  margin: 0 6px 2px 0;\n  width: 6px;\n  height: 6px;\n  border-radius: 50%;\n  background: currentColor;\n  box-shadow: 0 0 8px color-mix(in srgb,currentColor 45%,transparent);\n}\n.setup-view :is([data-state=connected], [data-state=ready], [data-ready=true]) { color: var(--green); }\n.setup-view :is([data-state=error], [data-error=true], [data-python-error], [data-connection-detail], [data-change=delete], [data-remove]) { color: var(--red); }\n.setup-view :is([data-state=bundled], [data-state=missing], [data-state=pending], [data-upgrade-hint]) { color: var(--gold); }\n.setup-view :is(.primary,.secondary) { min-height: 39px; border-radius: 9px; }\n.setup-view .primary { background: linear-gradient(112deg,#286de6,#505cec); box-shadow: 0 4px 16px #295bdf30, inset 0 1px #ffffff30; }\n.setup-view .primary:enabled:hover { filter: brightness(1.12); }\n.setup-view .secondary:hover:enabled { border-color: var(--blue); color: var(--blue); }\n.setup-notices { max-height: 92px; overflow: auto; scrollbar-width: thin; }\n.setup-notices:not(:empty) > p { margin-top: 8px; font-size: 13px; }\n.setup-stage {\n  container: scene / size;\n  position: relative;\n  flex: 1 0 300px;\n  width: 100%;\n  max-width: 1420px;\n  margin: auto;\n}\n.setup-view .assembly { position: absolute; inset: 0; margin: auto; height: min(100%,53cqw,750px); }\n.setup-view .label {\n  position: absolute;\n  left: 50%;\n  top: calc(min(52cqw,89cqh,640px) * .746);\n  translate: -50% 0;\n  max-width: 58%;\n  display: grid;\n  gap: 3px;\n  padding: 4px 9px;\n  border-radius: 8px;\n}\n.setup-view :is(.label,.node) strong { font-size: 16px; font-weight: 620; }\n.setup-view :is(.label,.node) strong::after {\n  content: '';\n  display: inline-block;\n  width: 6px;\n  height: 6px;\n  margin: 0 3px 2px 8px;\n  border: solid var(--muted);\n  border-width: 1.5px 1.5px 0 0;\n  transform: rotate(45deg);\n}\n.setup-view .label:hover { color: var(--blue); }\n.setup-view :is(.label,.node) small { color: var(--muted); font-size: 12px; }\n.setup-view .label > *, .setup-view .node small { max-width: 100%; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }\n.setup-view .node {\n  --node: var(--blue);\n  position: absolute;\n  top: 43%;\n  translate: 0 -50%;\n  width: clamp(172px, 20%, 246px);\n  display: grid;\n  grid-template-columns: minmax(0,1fr);\n  text-align: left;\n  padding: 19px 20px 17px;\n  border: 1px solid color-mix(in srgb,var(--node) 31%,var(--line));\n  border-radius: 17px;\n  background: linear-gradient(135deg,color-mix(in srgb,var(--node) 7%,var(--card)),var(--card) 85%);\n  box-shadow: var(--shadow);\n  transition: box-shadow .25s, border-color .25s, transform .25s var(--ease);\n}\n.setup-view .node.left { left: 3.5%; }\n.setup-view .node.right { right: 3.5%; --node: var(--violet); }\n.setup-view .node:is(:hover,.active) {\n  transform: translateY(-5px);\n  border-color: var(--node);\n  box-shadow: 0 14px 45px color-mix(in srgb,var(--node) 15%,transparent);\n}\n.setup-view .node-head { font-size: 12px; color: var(--muted); margin-bottom: 14px; }\n.setup-view .node-head .icon {\n  color: var(--node);\n  width: 42px;\n  height: 42px;\n  padding: 9px;\n  border-radius: 11px;\n  background: color-mix(in srgb, currentColor 12%, transparent);\n  border: 1px solid color-mix(in srgb, currentColor 23%, transparent);\n}\n.setup-view .node-head span { text-align: right; line-height: 1.35; }\n.setup-guide { margin: 0 auto; width: 100%; max-width: 1390px; }\n.setup-guide .setup-head { margin-bottom: 8px; }\n.setup-guide h2 { font-size: 14px; color: var(--soft); }\n.setup-guide .setup-head button { min-height: 25px; font-size: 12px; color: var(--muted); padding: 2px 6px; box-shadow: none; background: transparent; border: 0; }\n.setup-guide ol {\n  display: grid;\n  grid-template-columns: repeat(4,minmax(0,1fr));\n  border: 1px solid var(--line);\n  background: var(--glass);\n  padding: 9px;\n  border-radius: 18px;\n  box-shadow: var(--shadow);\n}\n.setup-guide li { display: flex; }\n.setup-guide li button {\n  display: grid;\n  position: relative;\n  grid-template-columns: auto minmax(0,1fr) auto;\n  align-items: center;\n  text-align: left;\n  gap: 3px clamp(10px,1.4cqw,22px);\n  width: 100%;\n  padding: clamp(12px,1.8vh,22px) clamp(10px,1.9cqw,33px);\n  font-size: 15px;\n  font-weight: 600;\n  line-height: 1.4;\n  border: 1px solid transparent;\n  border-radius: 11px;\n}\n.setup-guide li + li button::before {\n  content: '';\n  position: absolute;\n  height: 52%;\n  left: -1px;\n  width: 1px;\n  background: var(--line);\n}\n.setup-guide i {\n  grid-row: 1 / 3;\n  display: grid;\n  place-items: center;\n  width: 39px;\n  height: 39px;\n  color: var(--muted);\n  border-radius: 50%;\n  background: color-mix(in srgb,currentColor 8%,transparent);\n  border: 1px solid color-mix(in srgb,currentColor 22%,transparent);\n}\n.setup-guide i .icon { width: 20px; height: 20px; }\n.setup-guide li button::after {\n  content: '';\n  grid-area: 1/3/3/4;\n  width: 7px;\n  height: 7px;\n  border: solid var(--muted);\n  border-width: 1.5px 1.5px 0 0;\n  transform: rotate(45deg);\n}\n.setup-guide small { grid-area: 2/2; font-size: 12px; font-weight: 450; color: var(--muted); }\n.setup-guide li button:is(:enabled:hover,[aria-current=step]), .setup-view:not(.sheet-open) .setup-guide [data-step=current] {\n  background: color-mix(in srgb,var(--blue) 9%, transparent);\n  border-color: color-mix(in srgb,var(--blue) 38%, transparent);\n}\n.setup-guide li [data-step=done] :is(i,small) { color: var(--green); }\n.setup-guide li [data-step=done] small::before { content: '\u2713'; margin-right: 5px; }\n.setup-guide li [data-step=current] :is(i,small), .setup-guide li .working :is(i,small) { color: var(--blue); }\n.setup-guide li .working i { animation: setup-pulse 1.25s infinite alternate; }\n@keyframes setup-pulse { to { box-shadow: 0 0 0 6px var(--glow); } }\n\n.setup-view.sheet-open .setup-desk { margin-right: var(--drawer); }\n.setup-veil { display: none; }\n.setup-sheet {\n  position: absolute;\n  right: 0;\n  inset-block: 0;\n  width: var(--drawer);\n  display: flex;\n  flex-direction: column;\n  background: var(--sheet);\n  border-left: 1px solid var(--line);\n  box-shadow: -14px 0 44px #04143312;\n  transform: translateX(105%);\n  visibility: hidden;\n  transition: transform .36s var(--ease), visibility 0s .36s;\n}\n.sheet-open .setup-sheet { transform: none; visibility: visible; transition-delay: 0s; }\n.setup-sheet > .setup-head { border-bottom: 1px solid var(--line); padding: 17px 22px; }\n.setup-sheet [data-kicker] { display: block; font-size: 12px; color: var(--blue); margin-bottom: 4px; }\n#setup-heading { font-size: 20px; outline: none; }\n.setup-sheet [data-close-setup] { color: var(--muted); padding: 10px; border-radius: 8px; display: flex; }\n.setup-sheet [data-close-setup]:hover { background: var(--accent-soft); color: var(--blue); }\n.setup-sheet [data-close-setup] svg { width: 19px; height: 19px; }\n.setup-scroll { min-height: 0; flex: 1; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; padding: 20px 22px; font-size: 13px; }\n.setup-scroll [data-pane]:not([hidden]), .setup-scroll [data-fields]:not([hidden]) { animation: setup-in .24s var(--ease); }\n@keyframes setup-in { from { opacity: 0; transform: translateY(7px); } }\n.setup-scroll :where([data-pane],fieldset,[data-report],[data-deploy],[data-connection],#l3-body,#assistant-body,.setup-fields,.setup-inventory,.setup-links,[data-fields]) {\n  display: grid;\n  grid-template-columns: minmax(0,1fr);\n  min-width: 0;\n  gap: 15px;\n  align-content: start;\n}\n.setup-scroll .setup-tabs { display: flex; background: var(--canvas); padding: 4px; border-radius: 10px; gap: 3px; }\n.setup-tabs button { flex: 1; padding: 7px 3px; color: var(--muted); font-weight: 550; border-radius: 7px; line-height: 1.4; }\n.setup-tabs button:is(:hover,[aria-pressed=true]) { color: var(--blue); background: var(--accent-soft); }\n.setup-scroll .setup-login { grid-template-columns: minmax(0,1fr) minmax(88px,28%); }\n.setup-login .span-full { grid-column: 1 / -1; }\n.setup-fields label { display: grid; align-content: end; gap: 6px; font-size: 13px; font-weight: 550; min-width: 0; }\n.setup-fields label small { font-size: 12px; color: var(--muted); font-weight: 400; }\n.setup-fields b { color: var(--red); }\n.setup-fields :is(input,select) { background: var(--canvas); height: 41px; border-radius: 9px; text-overflow: ellipsis; }\n.setup-fields input:not([type=password]) { font-family: var(--mono); }\n.setup-scroll .field-hint { font-size: 12px; margin-top: -5px; }\n.setup-scroll summary { cursor: pointer; color: var(--soft); }\n.setup-scroll details p { margin-top: 6px; }\n.setup-submit, .setup-scroll [data-delete-row] { padding-top: 14px; border-top: 1px solid var(--line); }\n.setup-submit .muted { font-size: 12px; }\n.setup-submit > .secondary { margin-left: auto; }\n.setup-scroll form { gap: 11px; }\n.setup-submit .primary, .setup-scroll .setup-actions button { flex: auto; }\n.setup-submit [data-draft] { width: 100%; justify-content: space-between; color: var(--gold); }\n.setup-submit .text-button { font-size: 12px; padding: 2px 0; }\n.setup-scroll [data-go=openKB] { margin-right: auto; }\n.setup-view :is([role=status],[data-message],#agent-info) { padding: 10px 13px; border-radius: 10px; background: var(--accent-soft); color: var(--accent); }\n.setup-scroll [role=status] { margin-bottom: 13px; }\n.setup-view [data-error=true] { color: var(--red); background: color-mix(in srgb,var(--red) 9%,var(--card)); }\n.setup-scroll :is([data-hint],[data-ai-status],[data-python-meta],[data-workspace]) { overflow-wrap: anywhere; }\n.setup-view [data-owner-note], .setup-view [data-legacy-default], .l3-wizard [data-reason] { color: var(--gold); }\n.setup-view #agent-picker { grid-template-columns: minmax(0,1fr) auto; align-items: end; gap: 6px; }\n.setup-view #agent-picker button { padding-inline: 8px; min-height: 41px; }\n.setup-scroll :is([data-report-hint],[data-upgrade-result],[data-results],[data-availability]):empty { display: none; }\n.setup-scroll :is(.setup-links,.setup-inventory section) { border: 1px solid var(--line); padding: 13px; background: var(--canvas); border-radius: 12px; }\n.setup-links strong { color: var(--accent); }\n.setup-links code { white-space: break-spaces; font-family: var(--mono); unicode-bidi: isolate; }\n.setup-links li + li { border-top: 1px solid var(--line); }\n.setup-links[data-source-issue] { border-left: 3px solid var(--gold); }\n.setup-links[data-source-issue] strong { color: var(--gold); }\n.setup-check { display: grid; grid-template-columns: 83px minmax(0,1fr); gap: 4px; padding-block: 12px; border-bottom: 1px solid var(--line); }\n.setup-check .muted { grid-column: 1 / -1; }\n.setup-check [data-ok=true] { color: var(--green); }\n.setup-check [data-ok=false] { color: var(--gold); }\n.setup-inventory h3 { margin-bottom: 5px; }\n.setup-inventory section > div:empty::before { content: '\u672A\u68C0\u6D4B\u5230'; color: var(--muted); }\n:host([lang=en]) .setup-inventory section > div:empty::before { content: 'Not detected'; }\n.setup-item { padding: 6px 0; }\n.setup-item + .setup-item { border-top: 1px solid var(--line); }\n.setup-item .text-button { padding-inline: 0; }\n.l3-wizard [data-cards] { display: grid; gap: 8px; margin-top: 9px; }\n.l3-wizard [data-cards] label {\n  display: flex;\n  gap: 10px;\n  padding: 11px;\n  align-items: center;\n  border: 1px solid var(--line);\n  border-radius: 10px;\n  cursor: pointer;\n}\n.l3-wizard [data-cards] label:has(:checked) { border-color: var(--blue); background: var(--accent-soft); }\n.l3-wizard [data-cards] label:has(:disabled) { cursor: not-allowed; opacity: .58; }\n.l3-wizard input[type=checkbox] { flex: none; accent-color: var(--blue); }\n.l3-wizard .setup-row button { flex: auto; }\n.setup-scroll button { white-space: normal; }\n\n@container scene (min-aspect-ratio:19/10) {\n  .setup-view .label { top: calc(50% + min(89cqh,640px) * .30); }\n  .setup-view .node { top: 47%; }\n}\n@container paa (max-width:1100px) {\n  .setup-view.sheet-open .setup-desk { margin-right: 0; }\n  .sheet-open .setup-veil { display: block; position: absolute; inset: 0; background: #02091980; backdrop-filter: blur(3px); }\n}\n@container desk (max-width:1000px) {\n  .setup-view .node { min-width: 169px; padding: 14px; }\n  .setup-view .node.left { left: 0; }\n  .setup-view .node.right { right: 0; }\n  .setup-view .node strong { font-size: 14px; }\n  .setup-view .node-head .icon { width: 37px; height: 37px; padding: 7px; }\n  .setup-guide li button { font-size: 14px; padding: 14px 10px; gap: 4px 9px; grid-template-columns: auto minmax(0,1fr); }\n  .setup-guide li button::after { display: none; }\n  .setup-guide i { width: 32px; height: 32px; }\n  .setup-guide i .icon { width: 17px; height: 17px; }\n  .setup-layout > .setup-head button { font-size: 12px; padding: 6px 10px; }\n}\n@container desk (max-width:760px) {\n  .setup-view .node { min-width: 148px; padding: 11px; }\n  .setup-view .node-head { font-size: 11px; gap: 6px; margin-bottom: 8px; }\n  .setup-view .node-head .icon { width: 30px; height: 30px; padding: 5px; }\n  .setup-view .node strong { font-size: 13px; }\n  .setup-view :is(.node,.label) small { font-size: 11px; }\n  .setup-view .label strong { font-size: 14px; }\n  .setup-guide ol { padding: 5px; }\n  .setup-guide li button { font-size: 13px; padding: 12px 6px; }\n  .setup-guide small { font-size: 11px; }\n  .setup-identity h1 { max-width: 35cqw; }\n  .setup-head .setup-actions { gap: 6px; }\n}\n@container desk (max-width:625px) {\n  .setup-layout { padding: 16px; min-height: 680px; }\n  .setup-layout > .setup-head { display: block; }\n  .setup-identity h1 { max-width: 65cqw; }\n  .setup-layout .setup-actions { margin-top: 10px; }\n  .setup-actions button:not([data-manage]) { flex: 1; }\n  .setup-stage { flex-basis: 334px; }\n  .setup-view .assembly { height: 100%; }\n  .setup-view .label { top: calc((100% - 114px)/2 + min(84cqw,75cqh) * .27); padding: 0; max-width: 95%; }\n  .setup-view .node { top: auto; bottom: 6px; translate: 0; width: 48.5%; min-width: 0; height: 104px; border-radius: 13px; }\n  .setup-view .node strong { line-height: 1.25; }\n  .setup-view .node-head { margin-bottom: 3px; }\n  .setup-guide .setup-head { margin: 8px 0; }\n  .setup-guide ol { grid-template-columns: 1fr 1fr; gap: 4px; border-radius: 14px; }\n  .setup-guide li + li button::before { display: none; }\n  .setup-guide li button { padding: 9px 6px; }\n}\n@container paa (max-width:490px) {\n  .setup-view { --drawer: 100%; }\n  .setup-sheet > .setup-head, .setup-scroll { padding: 14px 16px; }\n}\n@media (prefers-reduced-motion: reduce) {\n  .setup-view *, .setup-view ::before, .setup-view ::after { animation: none !important; transition: none !important; }\n}\n";

// src/setup-rack.css
var setup_rack_default = '.setup-view .circuit {\n  position: absolute;\n  inset: 0;\n  width: 100%;\n  height: 100%;\n  overflow: visible;\n  color: var(--studio-blue);\n  pointer-events: none;\n}\n.setup-view .signals > g { transition: opacity .35s; }\n.setup-view .signals > g:last-child { color: var(--studio-purple); }\n.setup-view .assembly:has(.node.left:hover, .node.left.active) .signals > g:last-child,\n.setup-view .assembly:has(.node.right:hover, .node.right.active) .signals > g:first-child { opacity: .2; }\n.setup-view .circuit .beam {\n  stroke-dasharray: 3 8;\n  animation: rack-flow 11s linear infinite;\n}\n.setup-view .circuit .spark { filter: drop-shadow(0 0 5px currentColor); }\n.setup-view .assembly:has(.node:hover) .beam,\n.setup-view .assembly.running .beam { animation-duration: 2s; }\n\n.setup-view .rack {\n  --rack-ease: cubic-bezier(.22, .75, .18, 1);\n  display: block;\n  position: absolute;\n  top: 0;\n  left: 50%;\n  width: min(52cqw, 89cqh, 640px);\n  height: auto;\n  translate: -50% 0;\n  padding: 0;\n  border: 0;\n  background: transparent;\n  cursor: pointer;\n}\n.setup-view .rack > svg {\n  display: block;\n  width: 100%;\n  height: auto;\n  overflow: visible;\n  transform: perspective(1000px) rotateX(var(--pitch, 0deg)) rotateY(var(--yaw, 0deg));\n  transition: transform .38s var(--rack-ease);\n}\n:host(:not([data-theme="dark"])) .setup-view .rack .machine {\n  filter: drop-shadow(0 14px 17px #36538443);\n}\n.setup-view .rack .unit { transition: transform .6s var(--rack-ease); }\n.setup-view .rack:is(:hover, .active) .top { transform: translateY(-17px); }\n.setup-view .rack:is(:hover, .active) .low { transform: translateY(12px); }\n.setup-view .rack:hover .lid { filter: brightness(1.15); }\n.setup-view .rack:hover .lightline { filter: brightness(1.4); }\n.setup-view .rack .pulse { animation: rack-blink 2.6s infinite alternate; }\n.setup-view .rack .disc {\n  transform-origin: 300px 350px;\n  animation: rack-orbit 55s infinite linear;\n}\n.setup-view .rack .scan { display: none; }\n.setup-view .assembly.running .rack .scan {\n  display: block;\n  animation: rack-scan 1.65s ease-in-out infinite alternate;\n}\n.setup-view .assembly.running .rack .top { transform: translateY(-14px); }\n.setup-view .assembly.running .rack .disc { animation-duration: 9s; }\n.setup-view .assembly.running .rack .lightline { filter: drop-shadow(0 0 6px #5eeaff); }\n.setup-view .assembly.hold .rack :is(.pulse, .disc),\n.setup-view .assembly.hold .circuit .beam { animation: none; opacity: .25; }\n.setup-view .assembly.hold .rack .unit { filter: saturate(.35); }\n.setup-view .assembly.hold .rack .live,\n.setup-view .assembly.hold .circuit .spark { display: none; }\n\n@keyframes rack-blink {\n  0%, 35% { opacity: .36; }\n  80%, 100% { opacity: 1; }\n}\n@keyframes rack-flow { to { stroke-dashoffset: -110; } }\n@keyframes rack-orbit { to { rotate: 360deg; } }\n@keyframes rack-scan {\n  from { transform: translateY(-126px); }\n  to { transform: translateY(82px); }\n}\n\n@container scene (min-aspect-ratio: 19/10) {\n  .setup-view .rack { top: calc((100% - min(89cqh, 640px) * .9) / 2); }\n}\n@container desk (max-width: 625px) {\n  .setup-view .circuit { display: none; }\n  .setup-view .rack {\n    width: min(84cqw, 75cqh);\n    top: calc((100% - 114px - min(84cqw, 75cqh) * .92) / 2);\n  }\n}\n@media (prefers-reduced-motion: reduce) {\n  .setup-view .rack > svg { transform: none; }\n  .setup-view .rack *, .setup-view .circuit * {\n    animation: none !important;\n    transition: none !important;\n  }\n  .setup-view .circuit .spark { display: none; }\n}\n';

// src/knowledge-view.css
var knowledge_view_default = ".kb-view { display: flex; flex-direction: column; gap: var(--gap); flex: 1 0 auto; }\n.kb-view .page-head > div { flex: 1 1 380px; }\n.kb-view .notice { margin: 0; }\n#kb-retry { align-self: start; }\n.kb-map {\n  position: relative;\n  width: min(72%, 58dvh, 560px);\n  aspect-ratio: 1;\n  container-type: inline-size;\n  background: repeating-radial-gradient(circle, transparent 0 12.9%, var(--grid-line) 13%, transparent 13.4% 14%);\n  border-radius: 50%;\n}\n.kb-caption { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 4px 12px; }\n#kb-motion { display: inline-flex; align-items: center; gap: 6px; min-height: 30px; padding: 3px 6px; font-size: 12px; }\n#kb-motion::before { content: ''; width: 9px; height: 10px; border-inline: 3px solid; box-sizing: border-box; }\n.kb-map.paused + .kb-caption #kb-motion::before { border: 5px solid transparent; border-right: 0; border-left: 8px solid currentColor; }\n.kb-map::before, .kb-map::after {\n  content: '';\n  position: absolute;\n  inset: 10%;\n  pointer-events: none;\n  border-radius: 50%;\n  color: var(--blue);\n  background: conic-gradient(transparent 70%, currentColor 99%, transparent);\n  mask: radial-gradient(closest-side, transparent calc(100% - 2px), #000 calc(100% - 1px), transparent);\n  animation: kb-revolve 12s linear infinite;\n}\n.kb-map::after {\n  inset: 23%;\n  color: var(--green);\n  scale: -1 1;\n  animation-duration: 8s;\n  animation-delay: -4s;\n}\n.kb-core, .kb-cluster {\n  position: absolute;\n  translate: -50% -50%;\n  border-radius: 50%;\n  aspect-ratio: 1;\n}\n.kb-core {\n  inset: 50% auto auto 50%;\n  width: 33%;\n  display: grid;\n  align-content: center;\n  gap: 4px;\n  background: var(--glow);\n  border: 1px solid var(--blue);\n  box-shadow: 0 0 40px var(--glow), inset 0 0 16px var(--glow);\n  font-size: clamp(11px, 3cqi, 14px);\n  color: var(--soft);\n}\n.kb-core::after {\n  content: '';\n  position: absolute;\n  inset: -6%;\n  border-radius: 50%;\n  border: 2px solid transparent;\n  border-left-color: var(--blue);\n  border-right-color: var(--blue);\n  animation: kb-revolve 16s linear infinite;\n}\n@keyframes kb-revolve { to { transform: rotate(1turn); } }\n#kb-total { color: var(--text); font: 600 clamp(18px, 8cqi, 44px)/1.1 var(--mono); }\n.kb-cluster { width: 15%; color: var(--blue); transition: opacity .25s, scale .25s; }\n.kb-cluster:nth-child(4n+2) { color: var(--green); }\n.kb-cluster:nth-child(4n+3) { color: var(--violet); }\n.kb-cluster:nth-child(4n) { color: var(--gold); }\n.kb-cluster svg {\n  display: block;\n  pointer-events: none;\n  fill: currentColor;\n  filter: drop-shadow(0 0 6px color-mix(in srgb, currentColor 32%, transparent));\n  animation: kb-drift 5s ease-in-out -2.5s infinite alternate, kb-spin 29s linear infinite;\n}\n.kb-cluster:nth-child(even) svg { animation-direction: alternate, reverse; }\n.kb-cluster:nth-child(3n) svg { animation-duration: 5s, 21s; }\n@keyframes kb-drift {\n  from { translate: calc(-1 * var(--kb-dx)) calc(-1 * var(--kb-dy)); opacity: .78; }\n  to { translate: var(--kb-dx) var(--kb-dy); opacity: 1; }\n}\n@keyframes kb-spin { to { rotate: 1turn; } }\n.kb-map:is(.paused, :hover, :focus-within) { --kb-motion: paused; }\n.kb-map .kb-cluster svg, .kb-map .kb-core::after,\n.kb-map::before, .kb-map::after { animation-play-state: var(--kb-motion, running); }\n@media (prefers-reduced-motion: reduce) {\n  #kb-motion, .kb-map::before, .kb-map::after { display: none; }\n}\n.kb-cluster.dim { opacity: .32; }\n.kb-cluster .dim { opacity: .18; }\n.kb-cluster:is([aria-pressed=true],:hover,:focus-visible) { opacity: 1; scale: 1.07; box-shadow: 0 0 0 1px currentColor, inset 0 0 12px var(--glow); }\n.kb-cluster span {\n  position: absolute;\n  top: 50%;\n  translate: 0 -50%;\n  color: var(--soft);\n  max-width: 25cqi;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  overflow: hidden;\n  font-size: clamp(10px, 2.7cqi, 13px);\n}\n.kb-cluster .east { left: 102%; }\n.kb-cluster .west { right: 102%; }\n#kb-detail .studio-pane { height: clamp(460px, 100dvh - 218px, 840px); }\n.kb-pager, .kb-pager > div { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; }\n.kb-pager button { padding-inline: 9px; min-height: 30px; font-size: 12px; }\n#kb-range { font-size: 12px; }\n.kb-filter { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px 6px; }\n.kb-filter label { min-width: 0; }\n.kb-search { position: relative; grid-column: 1 / -1; }\n.kb-search .icon { position: absolute; inset: 50% auto auto 11px; transform: translateY(-50%); color: var(--muted); pointer-events: none; }\n#kb-query { padding-inline-start: 34px; }\n#kb-items { flex: 1; min-height: 0; overflow: auto; scrollbar-width: thin; }\n#kb-items li { border-top: 1px solid var(--line); }\n#kb-items button { display: grid; width: 100%; grid-template-columns: minmax(0, 1fr); gap: 5px; text-align: start; padding: 12px 8px; }\n#kb-items button:hover { background: var(--frost); color: var(--accent); }\n#kb-items button:focus-visible { outline-offset: -2px; }\n.kb-category { color: var(--accent); font: 12px/1.6 var(--mono); }\n#kb-items p { color: var(--soft); font-size: 13px; line-height: 1.65; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }\n#kb-empty { text-align: center; padding-block: 12px; }\n@container paa (max-width: 800px) {\n  .kb-map { width: min(80%, 420px); }\n  .kb-cluster span { display: none; }\n  #kb-detail .studio-pane { height: 510px; }\n}\n";

// src/canvas.css
var canvas_default = `.workbench {
  display: flex;
  flex-direction: column;
  height: 100%;
  --card: var(--agnes-bg-surface, #fff);
  --canvas: #f4f8ff;
  --line: #d5deef;
  --control: #bdcde4;
  --accent: #235bd0;
  --accent-soft: #e7efff;
  --text: var(--agnes-text-primary, #112643);
  --muted: #526682;
  --soft: #425773;
  --blue: #255fc8;
  --green: #007661;
  --gold: #995500;
  --violet: #7140c7;
  --red: #b52a45;
  --grid-line: #6993c344;
  --glow: #5a9dff26;
  --frost: #5182d610;
  --sky: #e2eeff;
  --glass: linear-gradient(117deg, #fff, #f3f7ffed);
  --shadow: 0 7px 20px #2957900c, 0 1px 3px #18447e0c;
  --sheet: linear-gradient(160deg, #f5f9ff, #fff 43%);
  background: var(--canvas);
  color: var(--text);
}
:host([data-theme="dark"]) .workbench {
  --card: #0d172b;
  --canvas: #070b19;
  --line: #293751;
  --control: #394a66;
  --accent: #85bbff;
  --accent-soft: #1c365b;
  --text: #ebf3ff;
  --muted: #a3b5cd;
  --soft: #c0d2eb;
  --blue: #87bdff;
  --green: #5ee2d0;
  --gold: #ffc477;
  --violet: #b89aff;
  --red: #ffa3af;
  --grid-line: #afcfff30;
  --glow: #347dff42;
  --frost: #97c1ff0e;
  --sky: #0b1935;
  --glass: linear-gradient(112deg, #162540ed, #0e182eeb 55%, #13203aee);
  --shadow: inset 0 1px #bedfff08, 0 6px 17px #0207144d;
  --sheet: linear-gradient(160deg, #13213a, #0a1223 43%);
}
.workbench > :is(.topbar, #navigation, #notice) { flex: none; }
.workbench .topbar { padding-block: 10px 4px; }
.workbench #navigation button { min-height: 42px; }
.workbench > #notice { margin: 0; padding: 7px var(--gutter); border-radius: 0; }
.workbench > :is(#setup,#tune,#experiments) { display: flex; flex: 1; min-width: 0; min-height: 0; padding: 0; }
.paa-studio {
  --tint-0: var(--blue);
  --tint-1: var(--violet);
  --tint-2: var(--green);
  --tint-3: var(--gold);
  flex: 1;
  display: flex;
  position: relative;
  min-width: 0;
  isolation: isolate;
  overflow: hidden;
}
.studio-main {
  flex: 1;
  container: studio / inline-size;
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: radial-gradient(ellipse 62% 68% at 50% 45%, var(--sky), transparent), var(--canvas);
  position: relative;
  overflow: auto;
  scrollbar-width: thin;
}
.studio-main::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: radial-gradient(circle, var(--grid-line) 1px, transparent 1.2px) var(--origin, 0 0) / 22px 22px;
  mask-image: linear-gradient(transparent 1%, black 23%, black 82%, transparent);
}
.studio-bar, .studio-dock, .studio-footer { flex: none; position: relative; }
.studio-bar, .studio-ops, .studio-heading, .studio-badge, .studio-tools,
.studio-sheet-head, .paa-studio :is(.btn,.link,.studio-tool) { display: flex; align-items: center; }
.studio-bar { gap: 10px 18px; padding: 20px 2.5cqi 0; justify-content: space-between; flex-wrap: wrap; align-items: flex-start; }
.studio-heading { gap: 5px 12px; flex: 1 1 235px; min-width: 0; flex-wrap: wrap; }
.studio-heading h1 { font-size: 21px; letter-spacing: .03em; }
.studio-heading p, .studio-sheet-head p { font-size: 13px; color: var(--muted); }
.studio-heading p { flex-basis: 100%; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.paa-studio :is(.studio-heading p,.studio-sheet-head p,.studio-badge):empty { display: none; }
.studio-badge {
  font-size: 12px;
  color: var(--muted);
  font-weight: 550;
  gap: 8px;
  border: 1px solid color-mix(in srgb,currentColor 20%,transparent);
  background: color-mix(in srgb,currentColor 10%,var(--card));
  padding: 3px 10px;
  border-radius: 15px;
}
.studio-badge::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; box-shadow: 0 0 10px currentColor; }
.studio-badge[data-tone=ready] { color: var(--green); }
.studio-badge[data-tone=warn] { color: var(--gold); }
.studio-badge[data-tone=live] { color: var(--blue); }
.studio-ops { gap: 9px; flex-wrap: wrap; }
.paa-studio :is(.btn, .link, .studio-tool) {
  justify-content: center;
  gap: 8px;
  border-radius: 9px;
  font-weight: 550;
  font-size: 13px;
  min-height: 36px;
  padding: 8px 14px;
  color: var(--text);
  border: 1px solid var(--control);
  background: var(--glass);
  box-shadow: var(--shadow);
}
.paa-studio .link { display: inline-flex; background: none; border: 0; box-shadow: none; padding: 2px 0; min-height: 26px; color: var(--blue); font-weight: 500; }
.paa-studio .link:hover { text-decoration: underline; }
.paa-studio .btn.danger { color: var(--red); }
.paa-studio .btn:is(:enabled:hover,:focus-visible) { color: var(--blue); border-color: var(--blue); box-shadow: 0 2px 12px var(--glow); }
.paa-studio :is(.btn.primary,.btn.primary:hover,button.primary) { color: white; background: linear-gradient(115deg,#2264e9,#5552e1); border-color: #769cf682; box-shadow: 0 3px 14px var(--glow), inset 0 1px #d1efff33; }
:host([data-theme="dark"]) .paa-studio button.primary { background: linear-gradient(115deg,#2d77f6,#605bf7); }
.paa-studio button.primary:enabled:hover { filter: brightness(1.1); }
.paa-studio button svg { flex-shrink: 0; }
.paa-studio .glass { background: var(--glass); border: 1px solid var(--control); border-radius: 16px; box-shadow: var(--shadow); }
.studio-surface { flex: 1; min-height: clamp(290px, 30cqi, 440px); position: relative; overflow: hidden; touch-action: none; user-select: none; cursor: grab; }
.studio-surface .studio-scene { position: absolute; width: 1340px; height: 540px; transform-origin: 0 0; }
.studio-surface.hand .studio-scene { pointer-events: none; }
.studio-surface.moving { cursor: grabbing; }
.studio-dock { margin-inline: auto; width: min(94%, 1190px); }
.studio-footer { display: grid; grid-template-columns: 1fr auto 1fr; padding: 12px 2.5cqi 14px; align-items: center; }
.studio-tools, .studio-map { background: var(--glass); border: 1px solid var(--line); border-radius: 13px; box-shadow: var(--shadow); padding: 5px; }
.studio-map { justify-self: end; border-radius: 10px; cursor: crosshair; }
.studio-map canvas { display: block; width: 128px; height: 50px; }
.studio-help { color: var(--muted); font-size: 11px; text-wrap: balance; padding-right: 10px; }
.studio-tools { gap: 3px; }
.studio-tools i { height: 18px; border-left: 1px solid var(--control); margin-inline: 5px; }
.paa-studio .studio-tool { min-width: 34px; min-height: 34px; padding: 0; background: none; color: var(--soft); border: 0; border-radius: 6px; box-shadow: none; }
.paa-studio .studio-tool:is([aria-pressed=true],:hover) { color: var(--blue); background: var(--accent-soft); }
.paa-studio .studio-zoom { font: 12px var(--mono); min-width: 48px; }
.studio-sheet {
  width: min(100%, clamp(398px, 31cqi, 490px));
  flex: none;
  container: inspector / inline-size;
  border-left: 1px solid var(--line);
  background: var(--sheet);
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scroll-padding: 95px 0 18px;
  box-shadow: -10px 0 25px #0019460a;
}
.studio-sheet-head { position: sticky; top: 0; z-index: 2; padding: 14px 18px; justify-content: space-between; gap: 8px; border-bottom: 1px solid var(--line); background: var(--card); }
.studio-sheet-head h2 { font-size: 17px; }
.studio-sheet-head p { font-size: 12px; margin-top: 3px; }
.studio-drawer { padding: 16px; }
.studio-veil { display: none; }
@container studio (max-width: 950px) {
  .studio-bar { padding: 12px 2cqi 0; }
  .studio-heading h1 { font-size: 18px; }
  .studio-ops { gap: 6px; }
  .studio-ops .btn { font-size: 12px; padding: 6px 10px; min-height: 32px; }
  .studio-dock { width: 96%; }
  .studio-footer { padding-block: 8px; }
  .studio-map canvas { width: 90px; height: 36px; }
}
@container paa (max-width: 960px) {
  .studio-sheet { position: absolute; inset: 0 0 0 auto; z-index: 2; }
  .studio-veil:has(+ .studio-sheet:not([hidden])) { display: block; position: absolute; inset: 0; z-index: 1; background: #04122a55; }
}
@container paa (max-width: 740px) {
  .workbench #navigation button { min-height: 34px; }
  .studio-main { display: block; }
  .studio-bar { padding: 14px 15px; }
  .studio-heading p { white-space: normal; }
  .studio-ops { width: 100%; }
  .studio-surface { min-height: 0; overflow: visible; touch-action: auto; cursor: auto; }
  .studio-surface .studio-scene { position: relative; width: 100%; height: auto; transform: none !important; }
  .studio-dock { margin: 14px auto 22px; width: calc(100% - 28px); }
  .studio-footer { display: none; }
}
@media (max-height: 810px) {
  .studio-bar { padding-top: 12px; }
  .studio-footer { padding-block: 8px; }
  .studio-map canvas { width: 100px; height: 40px; }
  .studio-surface { min-height: 308px; }
}
@media (prefers-reduced-motion: reduce) {
  .paa-studio *, .paa-studio ::after, .paa-studio ::before { animation: none !important; transition: none !important; }
}
`;

// src/studio.css
var studio_default = ".studio-page {\n  flex: 1;\n  min-width: 0;\n  min-height: 0;\n  display: flex;\n  flex-direction: column;\n  overflow: auto;\n  scrollbar-width: thin;\n  background: radial-gradient(var(--grid-line) .8px, transparent 1px) 0 0 / 22px 22px,\n    radial-gradient(ellipse 64% 76% at 32% 48%, var(--sky), transparent), var(--canvas);\n  padding-bottom: var(--space);\n}\n.studio-page > * { flex-shrink: 0; min-width: 0; }\n.studio-page .page-head h1 { font-size: clamp(20px, 2cqi, 26px); }\n.studio-page .page-head :is(.secondary,.primary) { min-height: 38px; border-radius: 10px; }\n.studio-page .secondary { background: var(--glass); }\n.studio-page .secondary:hover:enabled { border-color: var(--accent); color: var(--accent); }\n.studio-page button.primary {\n  background: linear-gradient(115deg, #2264e9, #5552e1);\n  box-shadow: 0 3px 14px var(--glow), inset 0 1px #d1efff33;\n}\n.studio-page button.primary:hover:enabled { filter: brightness(1.1); }\n.studio-split {\n  flex: 1 0 auto;\n  display: grid;\n  grid-template-columns: minmax(0, 1fr) clamp(360px, 34cqi, 480px);\n  align-items: center;\n  gap: clamp(16px, 2.6cqi, 42px);\n}\n.studio-split .studio-scene {\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  justify-content: center;\n  gap: 16px;\n  min-width: 0;\n  text-align: center;\n  animation: studio-arrive .34s ease-out;\n}\n.studio-split .studio-scene > * { max-width: 100%; }\n.studio-art { display: block; width: 100%; height: auto; max-height: 58dvh; }\n.studio-pane {\n  display: flex;\n  flex-direction: column;\n  gap: 16px;\n  min-width: 0;\n  max-height: max(460px, 100dvh - 218px);\n  overflow: auto;\n  scrollbar-width: thin;\n  padding: clamp(17px, 2cqi, 30px);\n  border-radius: 19px;\n  border: 1px solid var(--line);\n  background: var(--glass);\n  box-shadow: var(--shadow), 0 20px 58px #071a4009;\n  animation: studio-arrive .26s ease-out;\n}\n.studio-pane > * { min-width: 0; flex-shrink: 0; }\n.studio-page .studio-detail {\n  margin: 0 0 0 auto;\n  height: 100dvh;\n  width: min(454px, 100%);\n  max-height: 100dvh;\n  max-width: 100%;\n  padding: 24px;\n  border-radius: 18px 0 0 18px;\n  background: var(--sheet);\n}\n.studio-detail[open] { animation: studio-slide .26s ease-out; }\n.studio-detail > .studio-detail-head { display: flex; gap: 14px; align-items: center; justify-content: space-between; margin-bottom: 22px; }\n.studio-detail h3 { font-size: 18px; margin-block: 10px; }\n.studio-detail code { display: block; margin-top: 16px; color: var(--muted); font: 12px/1.6 var(--mono); user-select: all; }\n@keyframes studio-arrive { from { opacity: .2; transform: translateY(8px); } }\n@keyframes studio-slide { from { opacity: .2; transform: translateX(36px); } }\n@container paa (max-width: 800px) {\n  .studio-split { grid-template-columns: minmax(0, 1fr); align-content: start; }\n  .studio-pane { max-height: none; }\n  .studio-art { max-width: 540px; }\n  .studio-split .studio-scene { gap: 10px; }\n  .studio-page .page-head :is(.primary,.secondary) { min-height: 34px; padding: 6px 10px; }\n}\n@media (prefers-reduced-motion: reduce) {\n  .studio-page *, .studio-page ::before, .studio-page ::after { animation: none !important; transition: none !important; }\n}\n";

// src/experiment-canvas.css
var experiment_canvas_default = `#experiments .studio-ops :is(#refresh, #new-run, #delete-run) { width: auto; min-height: 36px; padding: 8px 14px; border-radius: 9px; }
#experiments #refresh { border-top-color: var(--control); }
#experiments #refresh:hover { border-top-color: var(--blue); }
#experiments #delete-run { color: var(--red); }
#experiments #delete-run:hover:enabled { border-color: var(--red); }
#experiments #progress-status {
  color: var(--muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
#experiments #progress-status[data-stale] { color: var(--gold); }
#experiments .investigation { height: 100%; display: flex; align-items: center; gap: 17px; }
.experiment-analysis {
  --sp-cyan: #08bce2;
  --sp-violet: #9677ff;
  --sp-amber: #ffa137;
  --sp-slate: #7293bf;
  --sp-wall: #96b0d6;
  --sp-face: #daeaff;
  --sp-well: #fff;
  --sp-well-mid: #eff6ff;
  --sp-well-edge: #bdd9ff;
  --sp-dust: #4f81bf;
  --sp-gauge: #3c85c9;
  --sp-scale: #3065a5;
  --sp-beacon: #007aa3;
  --sector-0: #006e91;
  --sector-1: var(--violet);
  --sector-2: var(--gold);
  --sector-3: #496a97;
  position: relative;
  flex: none;
  width: 900px;
  height: 540px;
}
:host([data-theme="dark"]) .experiment-analysis {
  --sp-cyan: #45e5ff;
  --sp-violet: #a287ff;
  --sp-amber: #ffb95b;
  --sp-slate: #7696c4;
  --sp-wall: #07132a;
  --sp-face: #081932;
  --sp-well: #060d1e;
  --sp-well-mid: #0d2041;
  --sp-well-edge: #172f57;
  --sp-dust: #7da9ee;
  --sp-gauge: #89c8ff;
  --sp-scale: #a3ccff;
  --sp-beacon: #cff5ff;
  --sector-0: var(--sp-cyan);
  --sector-3: #91acd4;
}
.experiment-analysis .dial { position: absolute; width: 600px; height: 540px; left: 178px; top: 0; }
.dial-graphic, .dial-leaders { position: absolute; inset: 0; }
.dial-leaders { pointer-events: none; }
.dial-leaders path { stroke-width: 1.3; opacity: .66; }
.dial-leaders circle { stroke: white; filter: drop-shadow(0 0 7px var(--glow)); }
#experiments .studio-surface.hand [data-sector] { pointer-events: none !important; }
.dial-hub {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 9px;
  width: 245px;
  height: 150px;
  border-radius: 50%;
  text-shadow: 0 1px 18px var(--glow);
}
.dial-hub:hover:enabled { background: radial-gradient(var(--glow), transparent 71%); }
.dial-hub small { font-size: 17px; color: var(--soft); letter-spacing: 1px; }
.dial-hub b { font-size: 32px; line-height: 1.18; font-weight: 630; }
.dial-hub span { font-size: 14px; color: var(--muted); }
.dial-hub small, .dial-callout span { max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dial-callout {
  position: absolute;
  top: var(--label-y);
  transform: translateY(-50%);
  left: 14px;
  width: 150px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  line-height: 1.2;
  text-align: left;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid transparent;
  color: var(--tint);
}
.dial-callout.right { left: 770px; width: 137px; }
.dial-callout:is(:hover, [aria-pressed=true]) { background: color-mix(in srgb, var(--tint) 10%, var(--card)); border-color: color-mix(in srgb, var(--tint) 44%, transparent); }
.dial-callout span { font-size: 16px; }
.dial-callout span::before { content: ''; vertical-align: middle; display: inline-block; height: 7px; width: 7px; margin-right: 8px; border-radius: 50%; background: var(--tint); box-shadow: 0 0 12px var(--tint); }
.dial-callout b { color: var(--text); font-size: 25px; letter-spacing: .025em; font-weight: 560; }
.dial-callout[aria-pressed=true] b { color: var(--tint); }
#experiments .dial-lookup { position: absolute; bottom: 6px; left: 478px; transform: translateX(-50%); font-size: 15px; color: var(--blue); }
#experiments p.dial-lookup { color: var(--muted); }

#experiments .specimen {
  width: 410px;
  flex: none;
  padding: 24px 25px;
  overflow-wrap: anywhere;
  border-radius: 20px;
  background: radial-gradient(ellipse at 20% 0, var(--glow), transparent 62%), var(--glass);
  box-shadow: var(--shadow), 0 18px 46px #0019460d;
}
.spec-label { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
.spec-label strong { font-size: 18px; color: var(--soft); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.spec-label span, .specimen > small { color: var(--muted); font-size: 14px; }
.specimen h2 { margin: 17px 0 7px; font-size: 24px; letter-spacing: -.02em; line-height: 1.35; }
.specimen h2 em { display: inline-block; color: var(--blue); font: 600 21px var(--mono); margin-right: 10px; }
.specimen p { font-size: 14px; color: var(--muted); line-height: 1.7; margin-bottom: 17px; }
.specimen .problem { color: var(--danger); }
.specimen:not(#placeholder) p { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.proof { border-top: 1px solid var(--line); padding-top: 5px; }
.proof-row, .proof-links { display: flex; align-items: center; width: 100%; gap: 10px; }
.proof-row { min-height: 43px; font-size: 14px; color: var(--soft); text-align: left; }
.proof-row:hover, .proof-row:hover svg { color: var(--blue); }
.proof-row svg { color: var(--muted); }
.proof-row b { margin-left: auto; text-align: right; color: var(--text); font-size: 16px; font-weight: 580; }
.proof-row .positive { color: var(--green); }
.proof-row .negative { color: var(--red); }
.proof-links { gap: 24px; padding: 8px 0 14px; border-bottom: 1px solid var(--line); }
.spec-controls, .proof-links { display: flex; flex-wrap: wrap; align-items: center; }
.spec-controls { gap: 11px; margin-top: 18px; }
.spec-controls .btn { padding: 9px 14px; font-size: 14px; max-width: 100%; }
#experiments .specimen .link { font-size: 14px; }
.spec-controls:has(.btn:not([hidden]) ~ .btn:not([hidden])) .btn { flex: 1 1 42%; }
.spec-controls:has(.btn:not([hidden]) ~ .btn:not([hidden])) .link { flex: 1 1 42%; }
/* Keep one accessible action while its equivalent in the sheet is visible. */
#experiments:has(.studio-sheet:not([hidden]) [data-tab=stage] #stage-action:not([hidden])) [data-stage-action],
#experiments:has(.studio-sheet:not([hidden]) [data-tab=evidence]) [data-delivery] { display: none; }

#experiments .sequence { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); padding: 8px 10px; max-width: 1160px; margin: auto; }
.sequence .step {
  display: grid;
  grid-template-columns: auto auto;
  position: relative;
  justify-content: center;
  align-items: center;
  gap: 6px;
  padding: 6px 0;
  color: var(--muted);
  border-radius: 11px;
}
.sequence .step:not(:last-child)::after { content: ''; position: absolute; top: 16px; width: calc(100% - 64px); left: calc(50% + 32px); border-top: 1px dashed var(--control); }
.sequence i { width: 19px; height: 19px; border: 1px solid var(--control); border-radius: 50%; display: grid; place-items: center; }
.sequence code { font: 600 14px var(--mono); text-align: left; }
.sequence b { grid-column: 1 / -1; line-height: 1.3; font-size: 14px; font-weight: 550; }
.sequence .step.done { color: var(--green); }
.sequence .done i { border-color: color-mix(in srgb, currentColor 60%, transparent); background: color-mix(in srgb, currentColor 15%, transparent); }
.sequence .step.done::after { border-color: color-mix(in srgb, currentColor 55%, transparent); }
.sequence .step.now { background: var(--accent-soft); color: var(--blue); box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 65%, transparent); }
.sequence .now i { border-color: currentColor; }
.sequence .now i::before { content: ''; background: currentColor; box-shadow: 0 0 9px currentColor; border-radius: 50%; width: 9px; height: 9px; }
.sequence .step:hover { background: var(--frost); color: var(--text); }
.sequence .skipped b { text-decoration: line-through; }
.sequence .skipped i::before { content: '\u2212'; line-height: 1; }

#experiments .studio-drawer { padding: 0 16px 20px; }
.experiment-tabs { position: sticky; z-index: 1; top: 62px; display: flex; align-items: center; gap: 2px; background: var(--canvas); border: 1px solid var(--line); padding: 4px; border-radius: 10px; margin-block: 12px 14px; }
.experiment-tab { flex: 1; font-size: 13px; border-radius: 6px; padding: 6px 0; white-space: nowrap; color: var(--muted); }
.experiment-tab:hover { color: var(--text); }
.experiment-tab[aria-pressed=true] { color: var(--accent); background: var(--accent-soft); box-shadow: inset 0 0 0 1px var(--control); }
#experiments .studio-drawer .layout { display: block; --gap: 13px; --space: 14px; padding: 0; }
#experiments .layout:not([data-tab=runs]) .sidebar, #experiments .layout[data-tab=runs] .main,
#experiments .layout:not([data-tab=stage]) .overview, #experiments .layout:not([data-tab=baseline]) .detail-grid,
#experiments .layout:not([data-tab=automation]) #automation, #experiments .layout:not([data-tab=evidence]) #other-evidence,
#experiments .sidebar-heading, #experiments .eyebrow { display: none; }
#experiments .sidebar { position: static; }
#run-versions { display: grid; gap: 8px; padding: 12px 14px; border-bottom: 1px solid var(--line); }
#run-versions select { width: 100%; min-width: 0; }
#run-versions small:empty { display: none; }
#run-versions button { justify-self: start; }
#run-more { display: block; margin: 10px auto; }
#run-advice { color: var(--gold); font-size: 12px; margin-top: 6px; }
#experiments .runs { max-height: none; }
#experiments .run-button { padding: 14px; }
#experiments .run-button strong { font-size: 15px; }
#experiments :is(.overview, .panel, .sidebar) { background: color-mix(in srgb, var(--sky) 35%, var(--card)); box-shadow: none; }
#experiments .run-heading { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
#experiments #model { font-size: 17px; }
#experiments #stages { gap: 6px; margin-block: 14px; }
#experiments .stage button { padding: 6px 0; gap: 4px; }
#experiments .stage button::before { display: none; }
#experiments .stage-detail { padding: 11px; }
#experiments .step-heading { gap: 4px; align-items: start; }
#experiments .step-list { font-size: 12px; }
#experiments .step-list li { gap: 5px; }
#experiments .step-list li small { font-size: 11px; }
#experiments .summary { gap: 6px; }
#experiments .summary div { padding: 7px 6px; }
#experiments .summary strong { font-size: 14px; }
#experiments .summary span { font-size: 11px; }
#experiments :is(th, td) { font-size: 12px; padding: 9px 4px; }
#experiments #automation-phase { font-size: 13px; }
#experiments #automation pre { color: var(--soft); max-height: 270px; scrollbar-width: thin; }
#experiments .dev-reason { font-size: 12px; }
#experiments .form-footer { flex-wrap: wrap; }
#experiments #evidence-items { grid-template-columns: minmax(0, 1fr); gap: 0; }
#evidence-items div { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; padding: 11px 0; border-bottom: 1px solid var(--line); }
#evidence-items dt { font-size: 13px; }
#evidence-items dd { color: var(--soft); text-align: right; max-width: 54%; }
#experiments .delivery { display: grid; gap: 7px; }
#experiments dialog { background: var(--sheet); border-color: var(--control); border-radius: 17px; scrollbar-width: thin; }
#experiments #create-dialog { max-height: 92dvh; width: min(600px, 94vw); scroll-padding-block: 14px 80px; }
#experiments #create-form { --pad: 22px; padding: var(--pad) var(--pad) 0; }
#experiments #create-form p { font-size: 13px; }
#experiments #create-form .field { margin-top: 13px; }
#experiments #create-form .experiment-target .field { margin-top: 0; }
#experiments #optimization-title { color: var(--blue); }
#experiments #create-form .capture-consent { padding: 11px 13px; border-radius: 11px; }
#experiments .stage-detail .capture-summary { margin-block: 10px; }
#experiments #create-form .dialog-actions { padding: 14px var(--pad); margin: 18px calc(-1 * var(--pad)) 0; }
#experiments #create-form .dialog-actions .primary { min-width: 112px; }
#experiments .report-dialog { max-height: 90dvh; }

#experiments:lang(en) #progress-status { white-space: normal; }
#experiments:lang(en) .dial-hub b { font-size: 25px; text-wrap: balance; }
#experiments:lang(en) .sequence .step { grid-template-rows: auto 1fr; }
#experiments:lang(en) .sequence b { align-self: start; text-wrap: balance; }
#experiments:lang(en) :is(.experiment-target, .optimization-limits) { align-items: end; }
@container paa (min-width: 741px) {
  #experiments:lang(en) .dial-lookup { width: max-content; }
  #experiments:lang(en) .specimen { padding: 18px 22px; }
  #experiments:lang(en) .specimen h2 { margin-top: 10px; font-size: 21px; }
  #experiments:lang(en) .specimen p { line-height: 1.5; margin-bottom: 10px; }
  #experiments:lang(en) .spec-controls { margin-top: 12px; }
}

@container studio (max-width: 950px) {
  #experiments .studio-ops :is(#refresh, #new-run, #delete-run) { min-height: 32px; padding: 6px 10px; }
  #experiments .sequence { padding: 6px; }
  .sequence :is(b, code) { font-size: 12px; }
  .sequence i { width: 16px; height: 16px; }
  .sequence .step:not(:last-child)::after { top: 14px; left: calc(50% + 25px); width: calc(100% - 50px); }
}
@container studio (max-width: 740px) {
  #experiments .sequence { grid-template-columns: repeat(4, minmax(0, 1fr)); row-gap: 6px; }
  .sequence .step:nth-child(4)::after { display: none; }
  .sequence b { font-size: 11px; }
  .sequence .step { gap: 4px; }
}
@container paa (max-width: 740px) {
  #experiments .investigation { display: block; padding: 0 13px; }
  .experiment-analysis { width: 100%; height: auto; }
  .experiment-analysis .dial { width: min(84cqi, 365px); height: auto; aspect-ratio: 600/540; position: relative; margin: 0 auto; left: auto; }
  .dial-hub { gap: 4px; width: 42%; height: 31%; }
  .dial-hub b { font-size: clamp(14px, 4cqi, 20px); }
  #experiments:lang(en) .dial-hub b { font-size: clamp(13px, 3.5cqi, 17px); }
  .dial-hub small, .dial-hub span { font-size: 11px; }
  .dial-leaders { display: none; }
  .dial-legend { display: grid; grid-template-columns: repeat(var(--count), minmax(0, 1fr)); }
  .dial-legend .dial-callout { width: auto; min-width: 0; position: static; transform: none; padding: 5px 0; gap: 4px; text-align: center; }
  .dial-callout span { font-size: 11px; }
  .dial-callout b { font-size: 15px; }
  .dial-callout span::before { width: 5px; height: 5px; margin-right: 4px; }
  #experiments .dial-lookup { position: static; transform: none; display: flex; justify-content: center; align-items: center; margin: 10px auto 15px; font-size: 12px; text-align: center; }
  #experiments .specimen { width: 100%; padding: 16px; margin-bottom: 6px; }
  .specimen h2 { font-size: 19px; margin-top: 12px; }
  .specimen h2 em { font-size: 17px; }
  .specimen p, .spec-label span { font-size: 12px; }
  .proof-row { font-size: 12px; min-height: 35px; }
  .proof-row b { font-size: 13px; }
  .spec-controls { margin-top: 12px; gap: 6px; }
  .spec-controls .btn { padding: 6px 9px; min-height: 34px; font-size: 12px; }
  .proof-links { padding: 8px 0 10px; }
  #experiments .specimen .link { font-size: 12px; }
}
@container studio (max-width: 520px) {
  #experiments .studio-ops :is(#refresh, #new-run, #delete-run) { padding-inline: 6px; }
  #experiments .studio-ops svg { display: none; }
}
@container paa (max-width: 450px) {
  #experiments #create-form { --pad: 16px; }
  #experiments .studio-drawer { padding-inline: 10px; }
  .experiment-tab { font-size: 12px; }
}
`;

// src/tune-view.css
var tune_view_default = ".tune-bench, .tune-fan { position: absolute; inset: 0; }\n.tune-fan { width: 100%; pointer-events: none; }\n.tune-device { position: absolute; left: -10px; top: 57px; width: 376px; border-radius: 24px; }\n.tune-chip { display: block; width: 100%; height: 376px; pointer-events: none; transition: filter .2s, transform .25s; }\n.tune-device:hover .tune-chip { filter: brightness(1.1); transform: translateY(-3px); }\n.tune-caption { display: grid; gap: 5px; position: relative; margin-top: -27px; padding-inline: 12px; text-align: center; }\n.tune-caption strong, .tune-caption small, .tune-setting strong, .tune-lane-name b, .tune-outcome span {\n  overflow: hidden;\n  white-space: nowrap;\n  text-overflow: ellipsis;\n}\n.tune-caption strong { font-size: 20px; color: var(--text); }\n.tune-caption small { font-size: 16px; color: var(--soft); }\n.tune-lanes { position: absolute; left: 449px; top: 17px; width: 883px; }\n.tune-lane { position: relative; width: 100%; height: 112px; display: block; text-align: left; border-radius: 13px; }\n.tune-lane::before { content: ''; position: absolute; inset: 2px 0 2px -17px; border-radius: 12px; border: 1px solid transparent; transition: .18s; }\n.tune-lane:is(:hover, .testing)::before {\n  border-color: color-mix(in srgb, var(--tint) 42%, transparent);\n  background: linear-gradient(110deg, color-mix(in srgb, var(--tint) 10%, transparent), transparent);\n}\n.tune-lane-name { position: absolute; left: 0; top: 13px; max-width: 646px; display: flex; gap: 13px; align-items: center; white-space: nowrap; }\n.tune-lane-name small, .tune-lane-name em {\n  font-size: 13px;\n  border: 1px solid color-mix(in srgb, var(--tint) 31%, transparent);\n  background: color-mix(in srgb, var(--tint) 9%, var(--card));\n  border-radius: 6px;\n  padding: 3px 9px;\n  color: var(--tint);\n  font-style: normal;\n  line-height: 1.4;\n}\n.tune-lane-name b { font-size: 18px; font-weight: 580; }\n.tune-lane-name em, .tune-result { border: 0; color: var(--green); background: color-mix(in srgb, var(--green) 10%, var(--card)); }\n.tune-track { position: absolute; left: 0; top: 47px; width: 646px; height: 50px; }\n.tune-track svg { width: 100%; height: 100%; overflow: visible; }\n.tune-track i { position: absolute; top: -36px; height: 112px; border-left: 1px dashed color-mix(in srgb, var(--soft) 60%, transparent); pointer-events: none; }\n.tune-lane:first-child .tune-track i { top: -10px; height: 86px; }\n.tune-lane:nth-child(4) .tune-track i { height: 91px; }\n.tune-track::after {\n  content: '';\n  position: absolute;\n  inset: -34px 0 -28px;\n  background: linear-gradient(90deg, var(--grid-line) 1px, transparent 1px) 0 0 / 25% 100%;\n  z-index: -1;\n  mask-image: linear-gradient(90deg, transparent 45%, black 49%);\n}\n.tune-lane:is(.winner, .testing) .channel { filter: drop-shadow(0 0 10px color-mix(in srgb, var(--tint) 34%, transparent)); }\n.tune-lane-rate {\n  position: absolute;\n  right: 0;\n  top: 24px;\n  display: grid;\n  align-items: baseline;\n  justify-content: end;\n  grid-template-columns: auto auto 18px;\n  gap: 3px 9px;\n  text-align: right;\n}\n.tune-lane-rate strong { color: var(--tint); font-size: 27px; letter-spacing: -.02em; }\n.tune-lane-rate small { font: 14px var(--mono); color: var(--muted); }\n.tune-lane-rate em { grid-column: 1 / 3; font-size: 15px; color: var(--muted); font-style: normal; }\n.tune-lane-rate svg { grid-column: 3; grid-row: 1 / 3; color: var(--muted); align-self: center; }\n.tune-lane-rate b { grid-column: 1 / 3; grid-row: 1 / 3; font-size: 17px; color: var(--muted); padding-top: 17px; }\n.testing .tune-lane-rate b { color: var(--tint); }\n.tune-ruler {\n  position: relative;\n  margin-top: -3px;\n  width: 646px;\n  background: repeating-linear-gradient(to right, var(--control) 0 1px, transparent 1px 2.5%) 0 0 / 100% 5px no-repeat;\n  height: 5px;\n}\n.tune-ruler span { position: absolute; top: 10px; transform: translateX(-50%); white-space: nowrap; color: var(--muted); font: 13px var(--mono); }\n.tune-ruler span:nth-child(2) { left: 25%; }\n.tune-ruler span:nth-child(3) { left: 50%; }\n.tune-ruler span:nth-child(4) { left: 75%; }\n.tune-ruler span:nth-child(5) { left: 100%; }\n.tune-outcome {\n  position: absolute;\n  bottom: 4px;\n  left: 449px;\n  right: 17px;\n  display: flex;\n  align-items: center;\n  gap: 11px;\n  font-size: 16px;\n  color: var(--soft);\n  min-height: 36px;\n}\n.tune-outcome > svg { color: var(--blue); flex: none; }\n.tune-outcome code { font: 16px var(--mono); color: var(--text); }\n.tune-outcome .link { margin-left: auto; flex: none; font-size: 16px; }\n.tune-outcome progress { width: 240px; height: 7px; accent-color: var(--green); }\n.tune-bench .bit { stroke-dasharray: 3 176; animation: tune-bit 5s linear infinite; }\n.tune-bench .bit.rapid { animation-duration: 1.1s; stroke-dasharray: 7 172; }\n.tune-bench .probe { animation: tune-probe 2.2s linear infinite; }\n@keyframes tune-bit { to { stroke-dashoffset: -179; } }\n@keyframes tune-probe { to { transform: translateX(646px); } }\n\n.tune-settings {\n  --model: #007799;\n  --data: #af397a;\n  display: grid;\n  grid-template-columns: 125px repeat(4, minmax(0, 1fr));\n  padding: 8px;\n}\n:host([data-theme=dark]) .tune-settings { --model: #53ebff; --data: #ff87cf; }\n.tune-tabs { display: grid; gap: 3px; justify-content: center; align-content: center; color: var(--soft); }\n.tune-tab { font-size: 12px; font-weight: 550; padding: 4px 15px; border: 1px solid transparent; border-radius: 7px; color: var(--muted); }\n.tune-tab:hover { color: var(--text); }\n.tune-tab[aria-pressed=true] { color: var(--blue); background: var(--accent-soft); border-color: var(--control); }\n.tune-setting { position: relative; display: flex; gap: 11px; align-items: center; padding: 9px 17px; text-align: left; min-width: 0; border-radius: 11px; }\n.tune-setting[data-setting=model] { --hue: var(--model); }\n.tune-setting[data-setting=gpu] { --hue: var(--blue); }\n.tune-setting[data-setting=datasetId] { --hue: var(--data); }\n.tune-setting[data-setting=level] { --hue: var(--gold); }\n.tune-setting::before { content: ''; position: absolute; background: var(--line); width: 1px; top: 12px; bottom: 12px; left: 0; }\n.tune-setting:hover { background: color-mix(in srgb, var(--hue) 9%, transparent); }\n.tune-setting small { color: var(--hue); font-size: 13px; }\n.tune-setting > span { display: grid; min-width: 0; gap: 4px; }\n.tune-setting strong { font-size: 15px; }\n.tune-setting svg:last-child { color: var(--muted); margin-left: auto; }\n.tune-setting .etched { width: 44px; height: 44px; color: var(--hue); filter: drop-shadow(0 0 6px color-mix(in srgb, var(--hue) 30%, transparent)); }\n\n.tune-pane, .tune-box, #tune [data-history], .tune-pane label, .tune-data {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr);\n  min-width: 0;\n  gap: 14px;\n}\n.tune-box { gap: 9px; padding: 15px; background: var(--frost); border: 1px solid var(--line); border-radius: 12px; }\n.tune-pane label { gap: 6px; font-size: 13px; color: var(--soft); font-weight: 550; }\n.tune-data { grid-template-columns: minmax(0, 1fr) max-content; gap: 6px; align-items: center; }\n.tune-data select { grid-column: 1 / -1; }\n.tune-pane code, #tune [data-source] { font: 12px/1.6 var(--mono); color: var(--soft); white-space: normal; }\n.tune-pane summary { cursor: pointer; font-weight: 550; font-size: 13px; }\n.tune-line { display: flex; gap: 7px; align-items: center; justify-content: space-between; flex-wrap: wrap; }\n.tune-line .btn { min-height: 32px; padding: 5px 10px; font-size: 12px; }\n.tune-plan dl { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }\n.tune-plan dt, #tune-workload { font-size: 12px; color: var(--muted); }\n.tune-plan dd { margin-top: 3px; font-size: 15px; font-weight: 620; }\n#tune-workload { padding-top: 10px; border-top: 1px solid var(--line); line-height: 1.7; }\n#tune [data-summary], .tune-status { color: var(--accent); font-size: 13px; font-weight: 550; }\n#tune [data-summary]::before, .tune-status::before {\n  content: ''; display: inline-block; width: 7px; height: 7px; margin-inline-end: 7px;\n  background: currentColor; border-radius: 50%; vertical-align: 2px;\n}\n#tune [data-state=ready], .tune-status[data-status=succeeded], #tune .tune-ok, .tune-score { color: var(--green); }\n#tune [data-state=blocked] { color: var(--gold); }\n.tune-status[data-status=cancelled] { color: var(--muted); }\n#tune [data-state=error], .tune-status[data-status=failed], #tune .tune-error { color: var(--red); }\n.tune-feedback { font-size: 13px; color: var(--accent); padding: 8px 12px; border-radius: 8px; margin-bottom: 10px; background: var(--accent-soft); }\n.tune-feedback[data-error=true] { color: var(--red); background: color-mix(in srgb, var(--red) 8%, var(--card)); }\n#tune .tune-upgrade { color: var(--gold); background: color-mix(in srgb, var(--gold) 9%, var(--card)); }\n#tune .paa-studio:has(.studio-sheet:not([hidden])) :is([data-message], [data-upgrade]) { display: none; }\n#tune .paa-studio:has(.studio-sheet:not([hidden]) [data-form]:not([hidden])) .studio-ops .primary { display: none; }\n.tune-score { font-size: 24px; }\n.tune-job { font-size: 13px; }\n.tune-model { font-family: var(--mono); font-weight: 550; }\n.tune-result { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 9px 11px; border-radius: 8px; font-weight: 600; }\n.tune-result strong { font-size: 19px; line-height: 1.25; }\n.tune-trial {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr) auto;\n  align-items: center;\n  gap: 5px 10px;\n  padding-top: 10px;\n  border-top: 1px solid var(--line);\n}\n.tune-trial code, .tune-trial progress, .tune-trial > span { grid-column: 1 / -1; }\n.tune-trial code { user-select: all; }\n.tune-trial > .tune-rate { grid-column: 2; grid-row: 1; font-weight: 600; }\n.tune-trial progress { width: 100%; height: 7px; accent-color: var(--blue); }\n.tune-best :is(strong, progress, .tune-rate) { color: var(--green); accent-color: var(--green); }\n\n@container studio (max-width: 1150px) {\n  .tune-settings { grid-template-columns: 92px repeat(4, minmax(0, 1fr)); }\n  .tune-tab { padding: 3px 10px; }\n  .tune-setting { padding: 7px 11px; gap: 8px; }\n  .tune-setting strong { font-size: 13px; }\n  .tune-setting .etched { width: 35px; height: 35px; }\n}\n@container studio (min-width: 871px) and (max-width: 1060px) {\n  :host([lang|=en]) .tune-setting svg:last-child { display: none; }\n}\n@container studio (max-width: 870px) {\n  .tune-setting svg { display: none; }\n  .tune-setting { padding: 6px 9px; }\n  .tune-setting strong, .tune-setting small { font-size: 12px; }\n}\n@container paa (max-width: 740px) {\n  .tune-bench { position: relative; padding: 0 16px; }\n  .tune-fan, .tune-ruler, .tune-track::after { display: none; }\n  .tune-device { position: relative; inset: auto; margin: 0 auto; display: flex; align-items: center; width: fit-content; max-width: 100%; }\n  .tune-chip { width: 145px; height: 134px; flex: none; }\n  .tune-caption { margin: 0; text-align: left; min-width: 0; padding: 0; }\n  .tune-caption strong { font-size: 14px; }\n  .tune-caption small { font-size: 12px; }\n  .tune-lanes { position: relative; inset: auto; width: 100%; }\n  .tune-lane { height: 73px; }\n  .tune-lane::before { left: -7px; }\n  .tune-lane-name { top: 7px; gap: 6px; max-width: calc(100% - 83px); }\n  .tune-lane-name b { font-size: 13px; }\n  .tune-lane-name small, .tune-lane-name em { font-size: 10px; padding: 1px 4px; }\n  .tune-track { top: 31px; width: calc(100% - 83px); height: 33px; }\n  .tune-lanes .tune-lane .tune-track i { top: 1px; height: 32px; }\n  .tune-lane-rate { top: 9px; grid-template-columns: 1fr; gap: 0; }\n  .tune-lane-rate svg { display: none; }\n  .tune-lane-rate strong { font-size: 15px; }\n  .tune-lane-rate small { grid-row: 2; font-size: 10px; }\n  .tune-lane-rate em { font-size: 11px; grid-row: 3; }\n  .tune-lane-rate b { font-size: 12px; }\n  .tune-outcome { position: static; font-size: 12px; flex-wrap: wrap; gap: 5px; padding: 7px 0 9px; }\n  .tune-outcome span { white-space: normal; flex: 1 1 115px; }\n  .tune-outcome code { font-size: 12px; order: 4; width: 100%; }\n  .tune-outcome .link { font-size: 12px; }\n  .tune-outcome progress { width: 25%; }\n  .tune-settings { grid-template-columns: repeat(2, minmax(0, 1fr)); padding: 5px; }\n  .tune-tabs { grid-column: 1 / -1; display: flex; justify-content: flex-start; border-bottom: 1px solid var(--line); padding: 2px 4px 6px; margin: 0 4px 4px; }\n  .tune-tabs strong { font-size: 12px; padding: 3px 1px; }\n  .tune-setting { gap: 6px; padding: 6px; }\n  .tune-setting:nth-child(even)::before { display: none; }\n  .tune-setting > span { gap: 1px; }\n  .tune-setting strong, .tune-setting small { font-size: 11px; }\n  .tune-setting .etched { display: block; width: 25px; height: 25px; }\n}\n@container paa (max-width: 480px) {\n  :host([lang|=en]) .tune-lane { height: 86px; }\n  :host([lang|=en]) .tune-lane-name { max-width: 100%; }\n  :host([lang|=en]) .tune-lane-rate { top: 26px; }\n  :host([lang|=en]) .tune-track { top: 37px; }\n}\n@container inspector (max-width: 325px) {\n  .tune-data { grid-template-columns: minmax(0, 1fr); justify-items: start; }\n  .tune-data select { width: 100%; }\n}\n";

// src/datasets-view.css
var datasets_view_default = "#datasets .page-head > :first-child { min-width: 0; flex: 1 1 330px; }\n#datasets .studio-scene { text-align: center; }\n.dataset-caption { max-width: 100%; }\n#dataset-name { font-size: clamp(17px, 2cqi, 20px); unicode-bidi: isolate; }\n#datasets [data-origin] { margin-top: 5px; }\n#datasets [data-hint] { font-size: 12px; text-wrap: balance; }\n#datasets .studio-art { color: var(--muted); }\n#datasets .studio-art[data-tone=live] { color: var(--blue); }\n#datasets .studio-art[data-tone=ready] { color: var(--green); }\n#datasets .studio-art text { font-size: 16px; font-weight: 580; }\n#datasets .studio-art:not([data-tone=ready]) .sync-lines { stroke-dasharray: 5 6; }\n#datasets .studio-art:not([data-tone=ready]) .sync-stream { display: none; }\n#datasets .studio-art[data-waiting] .sync-lines { animation: sync-wait 1.4s ease-in-out infinite; }\n@keyframes sync-wait { 50% { opacity: 1; } }\n.sync-stream use { animation: sync-stream 2s linear infinite; }\n.sync-stream use:nth-child(2) { animation-delay: -.4s; }\n.sync-stream use:nth-child(3) { animation-delay: -.8s; }\n.sync-sheets { animation: sync-float 5s ease-in-out infinite; }\n@keyframes sync-stream { to { stroke-dashoffset: -293; } }\n@keyframes sync-float { 50% { transform: translateY(-9px); } }\n\n.dataset-heading, .dataset-actions {\n  display: flex;\n  flex-wrap: wrap;\n  justify-content: space-between;\n  align-items: center;\n  gap: 8px;\n}\n#datasets [data-list] {\n  position: relative;\n  display: grid;\n  grid-template-columns: minmax(0, 1fr);\n  gap: 10px;\n  max-height: 295px;\n  overflow: auto;\n  scrollbar-width: thin;\n}\n#datasets [data-list]:empty, #datasets [data-workspace]:empty { display: none; }\n#datasets [data-pick] {\n  display: grid;\n  grid-template-columns: auto minmax(0, 1fr) auto;\n  width: 100%;\n  text-align: left;\n  align-items: center;\n  gap: clamp(8px, 1cqi, 12px);\n  padding: clamp(9px, 1cqi, 14px);\n  background: var(--frost);\n  border: 1px solid var(--line);\n  border-radius: 11px;\n  font-size: 13px;\n  outline-offset: -3px;\n}\n#datasets [data-pick]:is(:hover, [aria-pressed=true]) {\n  background: var(--accent-soft);\n  border-color: var(--blue);\n}\n#datasets [data-pick][aria-pressed=true] { box-shadow: inset 3px 0 var(--blue); }\n.dataset-summary { display: grid; grid-template-columns: minmax(0, 1fr); gap: 3px; }\n.dataset-summary strong { unicode-bidi: isolate; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }\n.dataset-summary .muted, #datasets-retention { font-size: 12px; }\n.dataset-symbol {\n  display: grid;\n  place-items: center;\n  width: 36px;\n  height: 38px;\n  border-radius: 9px;\n  color: var(--blue);\n  background: var(--glow);\n}\n.dataset-symbol .icon { width: 21px; height: 21px; stroke-width: 1.7; }\n#datasets [data-builtin] .dataset-file, #datasets article:not([data-builtin]) .dataset-builtin { display: none; }\n#datasets .studio-badge { max-width: 132px; line-height: 1.4; }\n#datasets .studio-badge::before { flex: none; }\n.dataset-detail { display: grid; gap: 10px; padding-top: 18px; border-top: 1px solid var(--line); }\n.dataset-detail :is(code, [data-workspace]) { font: 12px/1.55 var(--mono); user-select: all; }\n.dataset-detail [data-workspace] { color: var(--soft); }\n.dataset-actions { justify-content: flex-end; }\n.dataset-actions [data-remove] { margin-right: auto; }\n.dataset-actions .text-button { padding-inline: 0; }\n.dataset-actions .primary { order: 1; }\n#datasets .notice { margin: 0; }\n#datasets [data-pending] { color: var(--blue); }\n#datasets [data-error=true], #datasets [data-remove] { color: var(--red); }\n\n.studio-page .dataset-upload { padding: 0; overflow: hidden; }\n.dataset-upload[open] { display: flex; flex-direction: column; }\n.dataset-upload > * { padding: clamp(16px, 2cqi, 24px); }\n.dataset-upload .dataset-heading { border-bottom: 1px solid var(--line); }\n.dataset-upload .dataset-heading button { padding: 8px; }\n.dataset-upload section {\n  display: grid;\n  align-content: start;\n  grid-template-columns: minmax(0, 1fr);\n  gap: 18px;\n  overflow: auto;\n  overscroll-behavior: contain;\n  flex: 1;\n}\n.dataset-upload p { margin: 0; }\n.dataset-upload footer { border-top: 1px solid var(--line); display: grid; gap: 14px; }\n.dataset-upload .studio-ops { justify-content: flex-end; }\n.dataset-picker {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr);\n  justify-items: center;\n  gap: 6px;\n  position: relative;\n  padding: 30px 16px;\n  border: 1px dashed var(--accent);\n  border-radius: 9px;\n  background: color-mix(in srgb, var(--accent-soft) 42%, var(--card));\n  color: var(--accent);\n  text-align: center;\n  font-size: 13px;\n}\n.dataset-picker .icon { width: 30px; height: 30px; }\n.dataset-picker [data-file-name] { font-weight: 600; unicode-bidi: isolate; }\n.dataset-picker input {\n  position: absolute;\n  inset: 0;\n  width: 100%;\n  height: 100%;\n  opacity: 0;\n  cursor: pointer;\n}\n.dataset-picker:has(input:enabled:hover) { border-color: var(--accent); background: var(--accent-soft); }\n.dataset-picker:has(input:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }\n.dataset-picker:has(input:disabled) { opacity: .65; }\n.dataset-picker input:disabled { cursor: not-allowed; }\n#upload-limits { font-size: 12px; }\n#upload-privacy { font-size: 13px; }\n#datasets details { border: 1px solid var(--line); border-radius: 12px; background: var(--frost); padding: 14px; font-size: 13px; }\n#datasets summary { cursor: pointer; font-weight: 600; color: var(--accent); }\n#datasets details p { margin-top: 10px; }\n#datasets pre {\n  white-space: pre-wrap;\n  background: var(--canvas);\n  padding: 12px;\n  margin: 6px 0 0;\n  border-radius: 8px;\n  font: 12px/1.6 var(--mono);\n}\n@container paa (max-width: 800px) {\n  #datasets .studio-art { max-width: 570px; }\n  #datasets .studio-art text { font-size: 19px; }\n  #datasets .page-head button { padding-inline: 9px; }\n}\n@container paa (max-width: 380px) {\n  #datasets [data-pick] { grid-template-columns: auto minmax(0, 1fr); }\n  #datasets [data-state] { grid-column: 2; justify-self: start; max-width: none; }\n}\n";

// src/messages.js
var slots = /\{(\d+)\}/g;
var substitution = /\{(t?)(\d+)\}/g;
var separators = ["\n", " \xB7 ", " \uFF5C ", " / ", "\uFF1A"];
var normalize = (text2) => text2.trim().replace(/\s+/g, " ");
function template(key, output) {
  const parts = key.split(slots);
  const prefix = parts[0], suffix = parts.at(-1);
  const weight = key.replace(slots, "").length;
  return { prefix, weight, match(text2, translate2) {
    if (!text2.startsWith(prefix) || !text2.endsWith(suffix)) return;
    if (!prefix && !key.includes(" \xB7 ") && text2.includes(" \xB7 ") && !output.includes("{t0}")) return;
    const values = [];
    let start = prefix.length;
    for (let i = 1; i < parts.length; i += 2) {
      const end = i === parts.length - 2 ? text2.length - suffix.length : text2.indexOf(parts[i + 1], start);
      if (end < start) return;
      values[parts[i]] = text2.slice(start, end);
      start = end + parts[i + 1].length;
    }
    return output.replace(substitution, (_, nested, i) => nested ? translate2(values[i]) : values[i]);
  } };
}
function catalog(...resources) {
  const messages = /* @__PURE__ */ new Map(), patterns = /* @__PURE__ */ new Map();
  for (const [key, value] of Object.entries(Object.assign({}, ...resources))) {
    if (!/\{\d+\}/.test(key)) {
      messages.set(normalize(key), value);
      continue;
    }
    const rule = template(key, value);
    const initial = rule.prefix[0] ?? "";
    if (!patterns.has(initial)) patterns.set(initial, []);
    patterns.get(initial).push(rule);
  }
  for (const list of patterns.values()) list.sort((a, b) => b.weight - a.weight);
  function english2(source, depth2 = 0) {
    const text2 = source.trim();
    if (!text2 || depth2 > 10) return source;
    let output = messages.get(normalize(text2));
    if (output === void 0 && (/\p{Script=Han}/u.test(text2) || text2.includes("\uFF0C"))) {
      const nested = (part) => english2(part, depth2 + 1);
      for (const initial of [text2[0], ""]) {
        for (const rule of patterns.get(initial) ?? []) {
          output = rule.match(text2, nested);
          if (output !== void 0) break;
        }
        if (output !== void 0) break;
      }
      if (output === void 0) {
        const separator = separators.find((value) => text2.includes(value));
        if (separator) {
          const parts = text2.split(separator);
          const translated = parts.map(nested);
          if (translated.some((part, i) => part !== parts[i])) {
            output = translated.join(separator === "\uFF1A" ? ": " : separator);
          }
        }
      }
    }
    return output === void 0 ? source : source.replace(text2, () => output);
  }
  return english2;
}

// src/locales/bridge.js
var bridge_default = {
  // Approval titles
  "\u65AD\u5F00 SSH \u8FDE\u63A5\u5E76\u4FDD\u7559\u914D\u7F6E": "Disconnect SSH and keep the settings",
  "\u53EA\u8BFB\u68C0\u67E5\u5E76\u91CD\u65B0\u8FDE\u63A5\u5DF2\u4FDD\u5B58\u7684 SSH \u670D\u52A1\u5668": "Run a read-only check and reconnect to the saved SSH server",
  "\u5220\u9664\u5F53\u524D\u7528\u6237\u7684 SSH \u914D\u7F6E\u5E76\u505C\u6B62\u8BBF\u95EE\u8BE5\u670D\u52A1\u5668": "Delete the current user\u2019s SSH settings and stop accessing this server",
  "\u6D4B\u8BD5 SSH \u8FDE\u63A5": "Test the SSH connection",
  "\u53EA\u8BFB\u68C0\u6D4B GPU \u5B9E\u9A8C\u73AF\u5883": "Run a read-only check of the GPU experiment environment",
  "\u4FDD\u5B58\u5E76\u5207\u6362 PAA \u5B9E\u9A8C\u670D\u52A1\u5668": "Save and switch to this PAA experiment server",
  "\u6D4B\u8BD5 AGH \u540E\u53F0\u6A21\u578B\uFF08\u4E0D\u4FDD\u5B58\u9009\u62E9\uFF09": "Test the AGH background model without saving the selection",
  "\u5207\u6362 AI \u5F15\u64CE\uFF08\u4E0D\u590D\u5236\u5E95\u5EA7\u51ED\u636E\uFF09": "Switch AI engines without copying AGH credentials",
  "\u6838\u5BF9\u672C\u8F6E\u5019\u9009\u8865\u4E01\u7684 GPU \u6267\u884C\u6388\u6743": "Check GPU execution approval for this round\u2019s candidate patch",
  "\u6D4B\u8BD5 DeepSeek \u8FDE\u63A5\uFF08\u4E0D\u4FDD\u5B58\u5BC6\u94A5\uFF09": "Test the DeepSeek connection without saving the key",
  "\u6D4B\u8BD5\u8FDE\u63A5\u5E76\u4E3A\u5F53\u524D AGH \u7528\u6237\u52A0\u5BC6\u4FDD\u5B58 DeepSeek \u5BC6\u94A5": "Test the connection and save the encrypted DeepSeek key for the current AGH user",
  "\u79FB\u9664\u5F53\u524D AGH \u7528\u6237\u4FDD\u5B58\u7684 DeepSeek \u5BC6\u94A5": "Remove the current AGH user\u2019s saved DeepSeek key",
  "\u53EA\u8BFB\u68C0\u6D4B SSH \u4E3B\u673A\u3001SGLang\u3001\u6A21\u578B\u548C\u663E\u5361": "Run read-only checks on the SSH host, SGLang, models and GPUs",
  "\u90E8\u7F72\u9694\u79BB\u8FD0\u884C\u5668\u3001\u9A71\u52A8\u548C\u79BB\u7EBF\u516C\u5F00\u7ECF\u9A8C\u5E76\u5207\u6362\u670D\u52A1\u5668": "Deploy the isolated runner, driver and offline public knowledge, then switch servers",
  "\u5C06\u8BC4\u6D4B\u8BF7\u6C42\u5BFC\u5165\u5F53\u524D\u7528\u6237\u7684\u672C\u5730\u6570\u636E\u96C6\uFF08\u4E0D\u53D1\u9001\u5230 GPU \u670D\u52A1\u5668\uFF09": "Import evaluation requests into the current user\u2019s local dataset without sending them to the GPU server",
  "\u79FB\u9664\u672C\u5730\u4E0A\u4F20\u7684\u6570\u636E\u96C6\uFF08\u4FDD\u7559\u670D\u52A1\u5668\u526F\u672C\u548C\u5386\u53F2\u5B9E\u9A8C\uFF09": "Remove the local dataset upload and keep the server copy and past experiments",
  "\u901A\u8FC7 SSH \u5C06\u5B8C\u6574\u8BC4\u6D4B\u6570\u636E\u96C6\u90E8\u7F72\u5230\u5F53\u524D\u7528\u6237\u7684\u8FDC\u7AEF\u5DE5\u4F5C\u533A": "Deploy the full evaluation dataset to the current user\u2019s remote workspace over SSH",
  "\u540C\u6B65\u5185\u7F6E GSM8K-1319\uFF0C\u6267\u884C ninja --version\uFF08\u63A8\u7406\u73AF\u5883\u4F18\u5148\uFF09\u5E76\u68C0\u67E5 L3 \u7AD9\u70B9\u3001\u663E\u5361\u548C\u8BC4\u6D4B\u4F9D\u8D56": "Sync the bundled GSM8K-1319, run ninja --version (in the inference environment first), and check the L3 site, GPUs and evaluation dependencies",
  "\u786E\u8BA4 GSM8K\uFF081319 \u9898\uFF09\u3001\u6240\u9009\u663E\u5361\u4E0E\u542F\u52A8\u53C2\u6570\uFF0C\u6267\u884C 41 \u8BF7\u6C42\u5192\u70DF": "Confirm GSM8K (1,319 questions), the selected GPUs and launch arguments, then run a 41-request smoke test",
  "\u6838\u5BF9\u5B9E\u6D4B\u8BC1\u636E\u3001\u5C01\u5B58 S0 \u5E76\u5207\u6362 L3 \u53C2\u8003\u5B9E\u9A8C": "Verify measurement evidence, seal S0 and switch the L3 reference experiment",
  "\u542F\u52A8 SGLang \u5355\u5361\u79BB\u7EBF\u8C03\u4F18\uFF08\u4E0D\u4FEE\u6539\u5728\u7EBF\u670D\u52A1\uFF09": "Start offline SGLang tuning on one GPU without changing the live service",
  "\u8BF7\u6C42\u7EC8\u6B62\u79BB\u7EBF\u8C03\u4F18\u4EFB\u52A1": "Request cancellation of the offline tuning task",
  "\u542F\u52A8 S0 \u5192\u70DF": "Start the S0 smoke test",
  "\u542F\u52A8 S1 \u57FA\u7EBF": "Start the S1 baseline",
  "\u767B\u8BB0\u57FA\u7EBF\u51B3\u5B9A": "Record the baseline decision",
  "\u542F\u52A8 S2 \u6027\u80FD\u5206\u6790": "Start S2 profiling",
  "\u751F\u6210 S3 \u7B5B\u9009\u6750\u6599": "Generate S3 screening materials",
  "\u767B\u8BB0\u5019\u9009\u590D\u6838": "Record the candidate review",
  "\u542F\u52A8 S4 \u9A8C\u8BC1": "Start S4 validation",
  "\u542F\u52A8 S5 \u5BF9\u7167\u5B9E\u9A8C": "Start the S5 controlled experiment",
  "\u767B\u8BB0\u673A\u5236\u6838\u5BF9": "Record the mechanism check",
  "\u542F\u52A8 S6 \u8D28\u91CF\u9A8C\u6536": "Start S6 quality checks",
  "\u751F\u6210 S7 \u62A5\u544A": "Generate the S7 report",
  "\u6682\u505C\u5B9E\u9A8C": "Pause experiment",
  "\u7EE7\u7EED\u5B9E\u9A8C": "Resume experiment",
  "\u4ECE\u63A7\u5236\u53F0\u5220\u9664\u4EFB\u52A1\uFF08\u4FDD\u7559\u5B9E\u9A8C\u6587\u4EF6\uFF09": "Delete the task from the console and keep the experiment files",
  "\u53D6\u6D88\u4EFB\u52A1": "Cancel task",
  "\u521B\u5EFA\u5E76\u81EA\u52A8\u63A8\u8FDB\u63A8\u7406\u4F18\u5316\u5B9E\u9A8C": "Create and automatically run an inference optimization experiment",
  "\u63D0\u4EA4\u63A8\u7406\u4F18\u5316\u4EFB\u52A1": "Submit an inference optimization task",
  "\u767B\u8BB0\u4EBA\u5DE5\u51B3\u5B9A": "Record the manual decision",
  "\u4EC5\u6388\u6743\u672C\u6B21\u5B9E\u9A8C\u81EA\u52A8\u6267\u884C AI \u751F\u6210\u7684\u8865\u4E01\u5E76\u8FDB\u884C GPU \u5B9E\u6D4B": "Allow automatic execution and GPU testing of AI-generated patches for this experiment only",
  "\u6279\u51C6\u6B64\u7248\u672C\u751F\u6210\u4EE3\u7801\u5728 SSH \u670D\u52A1\u5668\u6267\u884C GPU \u5B9E\u6D4B\u548C\u540E\u7EED\u9A8C\u6536": "Approve this version of the generated code for GPU testing and subsequent acceptance checks on the SSH server",
  "\u62D2\u7EDD\u6267\u884C\u6B64\u5019\u9009": "Reject execution of this candidate",
  "\u540C\u6B65\u5B8C\u6574\u6570\u636E\u96C6\u5E76\u5728\u6240\u9009\u5355\u5361\u56DE\u653E\u771F\u5B9E\u8BF7\u6C42\uFF08\u4E0D\u4FEE\u6539\u5728\u7EBF\u670D\u52A1\uFF09": "Sync the full dataset and replay real requests on the selected GPU without changing the live service",
  // Approval fields
  "\u8BF7\u6C42\u53C2\u6570": "Request parameters",
  "\u5176\u4ED6\u53C2\u6570": "Additional parameters",
  "\u8BF7\u5C55\u5F00\u8BE6\u60C5\u6838\u5BF9\u6240\u6709\u9644\u52A0\u53C2\u6570\u3002": "Expand the details to review all additional parameters.",
  "\u6A21\u578B": "Model",
  "\u4F18\u5316\u76EE\u6807": "Optimization goal",
  "GPU \u6570\u91CF": "GPU count",
  "\u9884\u7B97\uFF08\u5206\u949F\uFF09": "Budget (minutes)",
  "\u57FA\u7840\u955C\u50CF": "Base image",
  "\u5019\u9009\u65B9\u6848": "Candidate",
  "\u51B3\u5B9A": "Decision",
  "\u9A8C\u6536\u53E3\u5F84": "Acceptance criteria",
  "\u6838\u5BF9\u7ED3\u8BBA": "Review findings",
  "\u786E\u8BA4\u4E8B\u9879": "Items to confirm",
  "\u542F\u52A8\u914D\u7F6E": "Launch settings",
  "P2 \u914D\u7F6E": "P2 settings",
  "\u57FA\u51C6\u6D4B\u8BD5": "Benchmark",
  "\u57FA\u7EBF\u6458\u8981": "Baseline digest",
  "\u6765\u6E90": "Source",
  "\u670D\u52A1\u5668": "Server",
  "SSH \u7528\u6237": "SSH user",
  "SSH \u7AEF\u53E3": "SSH port",
  "AGH \u4E3B\u673A\u5BC6\u94A5\u8DEF\u5F84": "Key path on the AGH host",
  "\u9A71\u52A8\u5165\u53E3": "Driver entry point",
  "\u7AD9\u70B9\u914D\u7F6E": "Site configuration",
  "\u53C2\u8003\u5B9E\u9A8C": "Reference experiment",
  "\u8F93\u51FA\u76EE\u5F55": "Output directory",
  "\u76EE\u6807 ID": "Target ID",
  "\u5B9E\u9A8C GPU \u7F16\u53F7": "Experiment GPU IDs",
  "\u8BC4\u6D4B\u6570\u636E SHA-256": "Evaluation data SHA-256",
  "\u6BCF\u8F6E\u56DE\u653E\u524D N \u6761": "Replay the first N requests per round",
  "\u6587\u4EF6\u540D": "File name",
  "\u8BF7\u6C42\u603B\u6570": "Total requests",
  "\u89C4\u8303\u5316\u5B57\u8282\u6570": "Normalized size (bytes)",
  "\u5F53\u524D\u5206\u7247": "Current chunk",
  "\u603B\u5206\u7247\u6570": "Total chunks",
  "\u7AD9\u70B9\u8BA1\u5212\u6458\u8981\uFF08SHA-256\uFF09": "Site plan digest (SHA-256)",
  "\u5B9E\u6D4B\u8BC1\u636E\u6458\u8981\uFF08SHA-256\uFF09": "Measurement evidence digest (SHA-256)",
  "\u63A8\u7406 Python": "Inference Python",
  "\u6A21\u578B\u8DEF\u5F84": "Model path",
  "\u8C03\u4F18\u5C42\u7EA7": "Tuning level",
  "GPU \u7F16\u53F7": "GPU ID",
  "SGLang \u6E90\u7801\u5BFC\u5165\u76EE\u5F55": "SGLang source import directory",
  "SGLang \u6E90\u7801\u6307\u7EB9\uFF08SHA-256\uFF09": "SGLang source fingerprint (SHA-256)",
  "AI \u5F15\u64CE": "AI engine",
  "\u5E95\u5EA7\u6A21\u578B\u8DEF\u7531": "AGH model route",
  "\u5B9E\u9A8C ID": "Experiment ID",
  "\u672C\u6B21\u5BA1\u6279\u6458\u8981 SHA-256": "Approval digest (SHA-256)",
  "\u4F18\u5316\u6A21\u5F0F": "Optimization mode",
  "\u8349\u7A3F\u63D0\u4EA4\u68C0\u67E5\u4E0A\u9650\uFF08\u7248\uFF09": "Maximum drafts submitted for checks",
  "\u81EA\u52A8\u63A8\u8FDB\u4E0A\u9650\uFF08\u5C0F\u65F6\uFF09": "Automatic run limit (hours)",
  "\u5141\u8BB8\u53D1\u9001\u76F8\u5173\u6E90\u7801": "Allow sending relevant source code",
  "\u8865\u4E01\u5BA1\u6279\u65B9\u5F0F": "Patch approval mode",
  "\u6388\u6743\u672C\u5B9E\u9A8C\u81EA\u52A8\u6267\u884C\u901A\u8FC7\u68C0\u67E5\u7684\u8865\u4E01": "Allow this experiment to automatically run patches that pass checks",
  "\u5185\u7F6E PAA \u8BF7\u6C42": "Bundled PAA request",
  "\u4FDD\u5B58\u4F4D\u7F6E": "Storage location",
  "AGH \u672C\u673A \xB7 \u5F53\u524D\u7528\u6237": "AGH host \xB7 Current user",
  "\u539F\u914D\u7F6E\u7248\u672C": "Original settings version",
  "\u5F53\u524D\u670D\u52A1\u5668": "Current server",
  "SSH \u76EE\u6807": "SSH target",
  "\u8303\u56F4": "Scope",
  "\u6388\u6743\u8303\u56F4": "Permission scope",
  "\u65E7\u5B9E\u9A8C": "Previous experiments",
  "\u5347\u7EA7\u4FDD\u62A4": "Upgrade safeguards",
  "\u5019\u9009\u6765\u6E90": "Candidate source",
  "S3 \u81EA\u52A8\u8865\u91C7": "S3 automatic capture",
  "\u4EFB\u52A1\u7BA1\u7406": "Task management",
  "\u65E2\u6709\u6388\u6743": "Existing permissions",
  "\u590D\u6838\u5F15\u64CE": "Review engine",
  "\u5C1A\u672A\u9009\u62E9": "Not selected",
  "\u540E\u53F0\u8C03\u7528\u4E0A\u9650": "Background request limits",
  "\u5B9E\u9A8C\u8BA1\u65F6": "Experiment timer",
  "\u81EA\u4E3B\u5F00\u53D1": "Autonomous development",
  "\u81EA\u52A8\u5BA1\u6279\u98CE\u9669": "Auto-approval risks",
  "\u6267\u884C\u9650\u5236": "Execution restrictions",
  "\u5F00\u53D1\u8303\u56F4": "Development scope",
  "\u8865\u4E01\u5BA1\u6279": "Patch approval",
  "\u98CE\u9669": "Risks",
  "\u672C\u673A\u7A0B\u5E8F": "Local program",
  "\u6A21\u578B\u8C03\u7528": "Model request",
  "\u51ED\u636E": "Credentials",
  "\u672C\u6B21\u8F93\u5165\u7684\u5BC6\u94A5": "Key entered this time",
  "\u5F53\u524D\u7528\u6237\u5DF2\u4FDD\u5B58\u7684\u5BC6\u94A5": "Current user\u2019s saved key",
  "\u540E\u7EED\u4F7F\u7528": "Future use",
  "\u8BC4\u6D4B\u6570\u636E": "Evaluation data",
  "{0} \xB7 {1} \u6761 \xB7 {2} \u5B57\u8282": "{0} \xB7 {1} requests \xB7 {2} bytes",
  "\u5B9E\u9A8C\u670D\u52A1\u7AEF\u53E3\uFF08\u4EC5\u56DE\u73AF\uFF09": "Experiment service port (loopback only)",
  "\u6388\u6743\u4ED3\u5E93\u5916\u5171\u4EAB\u4EE3\u7801\uFF08\u76EE\u5F55\u542B\u5B50\u9879\uFF09": "Approved shared code outside the repository (including subdirectories and files)",
  "\u6A21\u578B\uFF08\u7EED\uFF09": "Model (continued)",
  "{0}\u2026\uFF08\u5B8C\u6574\u5185\u5BB9\u89C1\u8BE6\u60C5\uFF09": "{0}\u2026 (see details for the full text)",
  // Permission scope and execution risks
  "\u4EC5\u5220\u9664\u672C\u673A\u4FDD\u5B58\u7684 SSH \u548C\u5DE5\u4F5C\u533A\u8DEF\u5F84\u914D\u7F6E\uFF0C\u4E0D\u5220\u9664\u79C1\u94A5\u3001\u8FDC\u7AEF\u5DE5\u4F5C\u533A\u3001\u6A21\u578B\u6216\u5B9E\u9A8C\u6570\u636E\uFF0C\u4E0D\u81EA\u52A8\u5207\u6362\u5230\u5176\u4ED6 SSH \u4E3B\u673A\u3002": "Only locally saved SSH settings and workspace paths will be deleted. Private keys, remote workspaces, models and experiment data will be kept. AGH will not automatically switch to another SSH host.",
  "\u786E\u8BA4\u6CA1\u6709\u4EFB\u52A1\u540E\u505C\u6B62\u8BBF\u95EE\uFF1B\u4FDD\u7559\u8FDE\u63A5\u3001\u521D\u59CB\u5316\u548C\u5B9E\u9A8C\u914D\u7F6E\uFF0C\u76F4\u81F3\u4E3B\u52A8\u91CD\u65B0\u8FDE\u63A5\u3002": "Access will stop once no tasks are running. Connection, setup and experiment settings will be kept until you reconnect manually.",
  "\u4F7F\u7528\u5F53\u524D\u914D\u7F6E\u9A8C\u8BC1\u975E\u4EA4\u4E92\u767B\u5F55\uFF0C\u6838\u5BF9\u5DF2\u90E8\u7F72\u7684\u5DE5\u4F5C\u533A\u3002\u4E0D\u4F1A\u81EA\u52A8\u90E8\u7F72\u3001\u542F\u52A8\u5B9E\u9A8C\u6216\u6062\u590D\u4EFB\u52A1\u3002": "Verify non-interactive login and check the deployed workspace using the current settings. Nothing will be deployed, started or resumed automatically.",
  "\u5411\u6240\u9009 AGH \u6A21\u578B\u53D1\u9001\u4E00\u6B21\u968F\u673A\u6821\u9A8C\u7801\uFF0C\u8D39\u7528\u7531\u8BE5\u8D26\u6237\u627F\u62C5\u3002\u4E0D\u53D1\u9001\u5B9E\u9A8C\u6570\u636E\uFF0C\u4E0D\u8BFB\u53D6\u8D26\u6237\u5BC6\u94A5\u3002": "Send one random verification code to the selected AGH model. The model account covers any charges. No experiment data will be sent or account keys read.",
  "\u5982\u9009\u62E9\u5F53\u524D\u9ED8\u8BA4\u6A21\u578B\uFF0C\u539F\u5148\u8DDF\u968F\u9ED8\u8BA4\u6A21\u578B\u7684\u65E7\u5B9E\u9A8C\u5C06\u7ED1\u5B9A\u5230\u6B64\u8D26\u6237\u548C\u6A21\u578B\u3002\u4E0D\u4F1A\u81EA\u52A8\u7EED\u8DD1\u3002": "If you select the current default model, previous experiments that followed the default will be tied to this account and model. They will not resume automatically.",
  "\u4EFB\u52A1\u8FD0\u884C\u4E2D\u8BF7\u6682\u7F13\u5347\u7EA7\u3002\u4EC5\u5728\u5F15\u64CE\u3001\u73AF\u5883\u4E0E S0 \u5C01\u5B58\u8BC1\u636E\u6838\u5BF9\u901A\u8FC7\u540E\u6CBF\u7528\u539F\u5B9E\u9A8C\u76EE\u5F55\uFF1B\u5426\u5219\u65E7\u7248\u672C\u4EC5\u4F9B\u67E5\u770B\uFF0C\u9700\u8981\u91CD\u65B0\u521D\u59CB\u5316 L3\u3002\u4E0D\u4F1A\u81EA\u52A8\u7EED\u8DD1\u3002": "Wait for running tasks to finish before upgrading. The original experiment directory will be reused only if the engine, environment and sealed S0 evidence pass verification. Otherwise, the previous version will be read-only and you must initialize L3 again. Experiments will not resume automatically.",
  "\u53EA\u6839\u636E\u672C\u8F6E\u5B9E\u6D4B\u70ED\u70B9\u7814\u7A76\u65B0\u8865\u4E01\uFF0C\u516C\u5F00\u7ECF\u9A8C\u4EC5\u4F9B\u53C2\u8003\uFF0C\u4E0D\u590D\u7528\u9884\u7F6E\u8865\u4E01\u3002\u65E0\u6CD5\u5F00\u53D1\u65F6\u4FDD\u7559\u539F\u7248\u5E76\u6682\u505C\u3002": "New patches will target only hotspots measured this round. Public knowledge is for reference only. Preset patches will not be reused. If development cannot proceed, the original version will be kept and the run paused.",
  "\u4EC5\u672C\u6B21\u4EFB\u52A1\uFF1A\u4FDD\u7559\u9002\u7528\u65F6\u7684\u4E00\u6B21\u6295\u5F71\u8865\u91C7\uFF0C\u53E6\u5141\u8BB8 AI \u5728\u5F00\u53D1\u53CA\u4FEE\u590D\u4E2D\u591A\u6B21\u6309\u9700\u8865\u91C7\u3002\u4F18\u5148\u79BB\u7EBF\u5206\u6790\uFF0C\u5FC5\u8981\u65F6\u989D\u5916\u5360\u7528\u539F GPU \u548C\u7AEF\u53E3\uFF0C\u5B8C\u6574\u56DE\u653E\u539F\u7248\u51BB\u7ED3\u8D1F\u8F7D\uFF0C\u65E0\u9700\u518D\u6B21\u786E\u8BA4\u3002\u76F8\u540C\u6A21\u5F0F\u7684\u70ED\u70B9\u590D\u7528\u7ED3\u679C\u3002\u4E0D\u6388\u6743\u6267\u884C\u751F\u6210\u4EE3\u7801\uFF0C\u4E0D\u4EE3\u66FF S4 \u9A8C\u8BC1\u3002": "For this task only: allow one extra projection capture when applicable, plus repeated on-demand AI captures during development and fixes. Offline analysis comes first. If needed, the original GPUs and port may be used again to replay the full frozen workload on the original version without further confirmation. Results are reused for the same hotspots and capture mode. This does not authorize running generated code or replace S4 validation.",
  "\u4EC5\u6388\u6743\u672C\u6B21\u4EFB\u52A1\u5728\u547D\u4E2D\u9002\u7528\u70ED\u70B9\u4E14\u901A\u8FC7\u68C0\u67E5\u65F6\uFF0C\u989D\u5916\u5360\u7528\u539F GPU \u548C\u7AEF\u53E3\uFF0C\u6309\u51BB\u7ED3\u8BF7\u6C42\u56DE\u653E\u539F\u7248\uFF0C\u6700\u591A\u4E00\u6B21\u3002\u4EC5\u63D0\u4F9B\u5206\u6790\u8BC1\u636E\uFF0C\u4E0D\u6388\u6743\u6267\u884C\u751F\u6210\u4EE3\u7801\uFF0C\u4E0D\u4EE3\u66FF S4 \u9A8C\u8BC1\u3002": "For this task only: if a relevant hotspot is found and checks pass, allow at most one extra replay of the frozen requests on the original version using the original GPUs and port. This provides evidence for analysis only. It does not authorize running generated code or replace S4 validation.",
  "\u672A\u6388\u6743\u989D\u5916\u5360\u7528 GPU \u56DE\u653E\u539F\u7248\u3002\u8865\u4E01\u5BA1\u6279\u4E0D\u5305\u542B\u8865\u91C7\u6388\u6743\u3002": "Extra GPU use to replay the original version is not authorized. Patch approval does not authorize extra captures.",
  "\u7531 PAA \u4EFB\u52A1\u5165\u53E3\u63A8\u8FDB\u548C\u5BA1\u6279\uFF0C\u4E0D\u6388\u4E88 AGH \u81EA\u4E3B\u5F00\u53D1\u6743\u9650\u3002\u53EA\u6709\u540C\u673A Linux \u4E0A\u542F\u7528\u7684 OpenCode \u80FD\u81EA\u52A8\u5F00\u53D1\uFF0C\u5426\u5219\u5C06\u5728 S3 \u6682\u505C\u3002": "PAA tasks manage execution and approvals. AGH is not authorized to develop patches autonomously. Automatic development requires OpenCode enabled on the same Linux host. Otherwise, the task will pause at S3.",
  "\u6CBF\u7528\u521B\u5EFA\u65F6\u7684\u7B56\u7565\u548C\u5269\u4F59\u9884\u7B97\uFF0C\u4E0D\u65B0\u589E\u6216\u91CD\u7F6E S3 \u8865\u91C7\u6388\u6743\u3002": "Keep the original policy and remaining budget. S3 extra capture permissions will not be added or reset.",
  "AGH \u540E\u53F0\u6A21\u578B \xB7 \u5C1A\u672A\u9009\u62E9 \xB7 \u53D1\u9001\u5B9E\u9A8C\u6458\u8981\u53CA\u5019\u9009\u8BC1\u636E\uFF0C\u53EF\u80FD\u4EA7\u751F\u8D39\u7528\u3002": "AGH background model \xB7 Not selected \xB7 Experiment summaries and candidate evidence will be sent. Charges may apply.",
  "AGH \u540E\u53F0\u6A21\u578B \xB7 {0} \xB7 \u53D1\u9001\u5B9E\u9A8C\u6458\u8981\u53CA\u5019\u9009\u8BC1\u636E\uFF0C\u53EF\u80FD\u4EA7\u751F\u8D39\u7528\u3002": "AGH background model \xB7 {0} \xB7 Experiment summaries and candidate evidence will be sent. Charges may apply.",
  "OpenCode \u517C\u5BB9\u6A21\u5F0F \xB7 \u53D1\u9001\u590D\u6838\u6750\u6599\u7ED9\u914D\u7F6E\u7684\u6A21\u578B\uFF0C\u53EF\u80FD\u4EA7\u751F\u8D39\u7528\u3002": "OpenCode compatibility mode \xB7 Review materials will be sent to the configured model. Charges may apply.",
  "\u6BCF\u4E2A\u5B9E\u9A8C\u6700\u591A 512 \u6B21\u3001\u7D2F\u8BA1\u9884\u4F30 1600 \u4E07 token\uFF08\u6309\u8F93\u5165\u5B57\u8282\u548C\u9884\u7559\u8F93\u51FA\u8BA1\u7B97\uFF09\u3002\u6682\u505C\u6216\u91CD\u8BD5\u4E0D\u91CD\u7F6E\u3002\u5B9E\u9645\u8D39\u7528\u4EE5\u6A21\u578B\u8D26\u6237\u4E3A\u51C6\u3002": "Each experiment is limited to 512 requests and an estimated 16 million tokens in total, based on input bytes and reserved output. Pausing or retrying does not reset these limits. See the model account for actual charges.",
  "\u786E\u8BA4\u6682\u505C\u6216\u81EA\u52A8\u63A8\u8FDB\u56E0\u62A5\u9519\u505C\u6B62\u540E\u4E0D\u518D\u8BA1\u65F6\uFF0C\u6062\u590D\u65F6\u6CBF\u7528\u5269\u4F59\u65F6\u9650\u3002\u7B49\u5F85\u5BA1\u6279\u4ECD\u8BA1\u65F6\u3002": "The timer stops once a pause is confirmed or an error stops automatic execution. Resuming uses the remaining time. Time spent waiting for approval still counts.",
  "\u5411 AGH \u6A21\u578B\u53D1\u9001\u672C\u8F6E\u53D7\u9650\u6846\u67B6\u6E90\u7801\u3001\u6A21\u578B\u7ED3\u6784\u3001\u5B9E\u6D4B\u70ED\u70B9\u53CA\u4FEE\u590D\u53CD\u9988\uFF0C\u7528\u4E8E\u5206\u6790\u3001\u7F16\u5199\u548C\u590D\u6838\u65B0\u8865\u4E01\u3002": "Send a limited subset of framework source code, model architecture, measured hotspots and feedback on fixes from this round to the AGH model to analyze, write and review new patches.",
  "\u6700\u591A\u63D0\u4EA4 {0} \u7248\u8349\u7A3F\u3001{1} \u5C0F\u65F6\u3002\u901A\u8FC7\u9759\u6001\u68C0\u67E5\u540E\u4EE5 SSH \u7528\u6237\u6743\u9650\u6267\u884C\u751F\u6210\u4EE3\u7801\uFF0C\u5931\u8D25\u53EF\u81EA\u52A8\u4FEE\u590D\u5E76\u518D\u6B21\u5B9E\u6D4B\uFF0C\u4E0D\u518D\u9010\u7248\u8BE2\u95EE\u3002\u786E\u8BA4\u8D85\u65F6\u540E\uFF0C\u7EE7\u7EED\u8FD0\u884C\u5C06\u91CD\u65B0\u6838\u5BF9\u5E76\u6309\u539F\u6388\u6743\u91CD\u6D4B\u540C\u4E00\u7248\u3002\u4E0D\u662F\u7CFB\u7EDF\u7EA7\u6C99\u7BB1\uFF0C\u4E0D\u81EA\u52A8\u4E0A\u7EBF\u3002": "Draft limit: {0}. Time limit (hours): {1}. Generated code that passes static checks runs with the SSH user\u2019s permissions. Failures may trigger automatic fixes and retests without approval for each version. After a confirmed timeout, resuming will recheck and retest the same version under the original authorization. There is no system-level sandbox or automatic deployment to production.",
  "\u6BCF\u4E2A\u65B0\u8865\u4E01\u901A\u8FC7\u9759\u6001\u68C0\u67E5\u540E\uFF0C\u4ECD\u987B\u9010\u7248\u4EBA\u5DE5\u6279\u51C6\u624D\u80FD\u4EE5 SSH \u7528\u6237\u6743\u9650\u6267\u884C GPU \u5B9E\u6D4B\u3002": "After static checks pass, each new patch version still needs manual approval before GPU testing with the SSH user\u2019s permissions.",
  "\u540C\u673A Linux \u4E0A\u53EF\u5411\u6A21\u578B\u53D1\u9001\u76F8\u5173\u6E90\u7801\u3001\u6A21\u578B\u7ED3\u6784\u548C\u5B9E\u6D4B\u70ED\u70B9\uFF0C\u81EA\u52A8\u5F00\u53D1\u5E76\u8FD0\u884C\u901A\u8FC7\u68C0\u67E5\u7684\u751F\u6210\u4EE3\u7801\u3002\u4E0D\u662F\u7CFB\u7EDF\u7EA7\u6C99\u7BB1\u3002": "On the same Linux host, relevant source code, model architecture and measured hotspots may be sent to the model. Generated code may be developed automatically and run after it passes checks. There is no system-level sandbox.",
  "\u6B64\u73AF\u5883\u4EC5\u652F\u6301 OpenCode \u590D\u6838\uFF0C\u4E0D\u4F1A\u901A\u8FC7 SSH \u81EA\u4E3B\u5F00\u53D1\u3002\u65B0\u4EFB\u52A1\u65E0\u6CD5\u5F00\u53D1\u65F6\u5728 S3 \u6682\u505C\u3002": "This environment supports OpenCode review only, not autonomous development over SSH. New tasks pause at S3 if development cannot proceed.",
  "\u82E5\u672C\u5B9E\u9A8C\u5DF2\u9009\u81EA\u52A8\u5BA1\u6279\uFF0C\u6062\u590D\u540E\u53EF\u7EE7\u7EED\u4EE5 SSH \u7528\u6237\u6743\u9650\u6267\u884C\u9759\u6001\u68C0\u67E5\u901A\u8FC7\u7684\u8865\u4E01\uFF0C\u4E0D\u9010\u7248\u8BE2\u95EE\u3002": "If auto-approval is enabled for this experiment, patches that pass static checks can continue to run with the SSH user\u2019s permissions after resuming, without approval for each version.",
  "\u8BF7\u5148\u5728\u5B9E\u9A8C\u4E2D\u5BA1\u67E5\u8BA1\u5212\u3001\u8865\u4E01\u548C\u6D4B\u8BD5\u4EE3\u7801\u3002\u8FDC\u7AEF\u4EE5 SSH \u7528\u6237\u6743\u9650\u8FD0\u884C\u751F\u6210\u4EE3\u7801\uFF0C\u4E0D\u662F\u7CFB\u7EDF\u7EA7\u6C99\u7BB1\u3002": "Review the plan, patch and test code in the experiment first. Generated code runs remotely with the SSH user\u2019s permissions, not in a system-level sandbox.",
  "\u6309\u9700\u4ECE registry.npmjs.org \u5B89\u88C5\u5E76\u6821\u9A8C OpenCode\uFF0C\u4E0D\u4FEE\u6539\u5168\u5C40\u73AF\u5883\u3002": "Install and verify OpenCode from registry.npmjs.org as needed without changing the global environment.",
  "api.deepseek.com \xB7 deepseek-flash \xB7 \u53D1\u9001\u56FA\u5B9A\u6D4B\u8BD5\u6D88\u606F\uFF0C\u53EF\u80FD\u4EA7\u751F\u8D39\u7528\u3002": "api.deepseek.com \xB7 deepseek-flash \xB7 A fixed test message will be sent. Charges may apply.",
  "\u81EA\u52A8\u590D\u6838\u4F1A\u5C06\u5B9E\u6D4B\u6458\u8981\u3001\u5019\u9009\u6750\u6599\u53D1\u7ED9 DeepSeek\uFF1B\u672C\u673A Linux \u5F00\u53D1\u8FD8\u53EF\u80FD\u53D1\u9001\u76F8\u5173\u4EE3\u7801\u3002": "Automatic reviews send measurement summaries and candidate materials to DeepSeek. Local Linux development may also send relevant code.",
  // Service and session errors
  "\u51C6\u5907 AGH \u672C\u5730 Python \u8FD0\u884C\u65F6": "Prepare the local Python runtime on the AGH host",
  "AGH \u4E3B\u673A \xB7 \u63D2\u4EF6\u8FD0\u884C\u65F6\u7F13\u5B58": "AGH host \xB7 Plugin runtime cache",
  "\u4F18\u5148\u4F7F\u7528\u5185\u7F6E\u5305\uFF0C\u5426\u5219\u4ECE GitHub Releases \u4E0B\u8F7D\u5F53\u524D\u5E73\u53F0\u7684 Python \u8FD0\u884C\u65F6\uFF0C\u6821\u9A8C\u540E\u5B89\u88C5\u3002\u4E0D\u4FEE\u6539\u7CFB\u7EDF Python \u6216\u8FDC\u7A0B\u670D\u52A1\u5668\u3002": "Use the bundled archive if available, otherwise download the Python runtime for this host from GitHub Releases. Verify it before installation. No changes to system Python or the remote server.",
  "\u65E0\u6CD5\u68C0\u6D4B\u672C\u5730 Python \u8FD0\u884C\u65F6\uFF0C\u8BF7\u68C0\u67E5\u63D2\u4EF6\u6587\u4EF6\u548C AGH \u6570\u636E\u76EE\u5F55\u7684\u8BBF\u95EE\u6743\u9650\u3002": "Could not check the local Python runtime. Check access to the plugin files and the AGH data directory.",
  "Python \u8FD0\u884C\u65F6\u6821\u9A8C\u5931\u8D25\uFF0C\u672A\u542F\u52A8\u5F15\u64CE\u3002\u8BF7\u91CD\u65B0\u4E0B\u8F7D\u6216\u4F7F\u7528\u53EF\u4FE1\u7684\u5B8C\u6574\u79BB\u7EBF\u5B89\u88C5\u5305\u3002": "Python runtime verification failed. The engine did not start. Download again or use a trusted full offline package.",
  "Python \u8FD0\u884C\u65F6\u4E0B\u8F7D\u5931\u8D25\u3002\u8BF7\u68C0\u67E5 AGH \u4E3B\u673A\u80FD\u5426\u8BBF\u95EE GitHub Releases\uFF0C\u5237\u65B0\u91CD\u8BD5\u6216\u5B89\u88C5\u5B8C\u6574\u79BB\u7EBF\u5305\u3002": "Python runtime download failed. Check access to GitHub Releases from the AGH host. Refresh to retry or install the full offline package.",
  "Python \u8FD0\u884C\u65F6\u5B89\u88C5\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5 AGH \u6570\u636E\u76EE\u5F55\u6743\u9650\u3001\u78C1\u76D8\u7A7A\u95F4\u548C\u89E3\u538B\u5DE5\u5177\u3002": "Python runtime installation failed. Check AGH data directory permissions, free disk space and the archive extraction tool.",
  "\u672C\u673A Python \u8FD0\u884C\u65F6\u7F13\u5B58\u5F02\u5E38\uFF0C\u5DF2\u505C\u6B62\u542F\u52A8\u3002\u8BF7\u7BA1\u7406\u5458\u68C0\u67E5 AGH \u6570\u636E\u76EE\u5F55\u4E2D\u7684\u8FD0\u884C\u65F6\u7F13\u5B58\u3002": "Startup blocked. Ask an administrator to check the Python runtime cache in the AGH data directory.",
  "\u8FD0\u884C\u65F6\u51C6\u5907\u8BB0\u5F55\u5DF2\u5931\u6548\uFF0C\u8BF7\u5237\u65B0\u91CD\u8BD5\u3002": "The runtime preparation status has expired. Refresh to retry.",
  "\u6B63\u5728\u51C6\u5907\u672C\u673A Python \u8FD0\u884C\u65F6\uFF0C\u672C\u6B21\u64CD\u4F5C\u672A\u6267\u884C\u3002\u8BF7\u7B49\u5F85\u5B89\u88C5\u5B8C\u6210\u540E\u91CD\u65B0\u63D0\u4EA4\u3002": "Preparing the local Python runtime. No action was performed. Submit again after installation finishes.",
  "\u5185\u7F6E PAA \u652F\u6301 Windows x64\u3001Apple \u82AF\u7247 Mac \u548C Linux x86-64\uFF08glibc\uFF09\u3002": "Bundled PAA supports Windows x64, Macs with Apple silicon and Linux x86-64 (glibc).",
  "\u5185\u7F6E PAA \u542F\u52A8\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u63D2\u4EF6\u5B89\u88C5\u5305\u3001AGH \u6570\u636E\u76EE\u5F55\u6743\u9650\u53CA\u5269\u4F59\u7A7A\u95F4\u3002": "Bundled PAA failed to start. Check the plugin package, AGH data directory permissions and available disk space.",
  "\u5185\u7F6E PAA \u8FDE\u63A5\u4E2D\u65AD\uFF0C\u8BF7\u5237\u65B0\u91CD\u8BD5\u3002": "Lost connection to bundled PAA. Refresh and try again.",
  "\u672A\u6536\u5230 PAA \u56DE\u6267\uFF0C\u8BF7\u5237\u65B0\u4EFB\u52A1\u5217\u8868\u6838\u5BF9\u6267\u884C\u7ED3\u679C\u3002": "PAA did not acknowledge the request. Refresh the task list to check the outcome.",
  "\u670D\u52A1\u672A\u8FD4\u56DE PAA \u683C\u5F0F\u7684\u6570\u636E\u3002": "The service did not return data in PAA format.",
  "\u670D\u52A1\u5668\u914D\u7F6E\u5DF2\u66F4\u6539\uFF0C\u8BF7\u5728\u670D\u52A1\u5668\u914D\u7F6E\u9875\u91CD\u65B0\u8BFB\u53D6\u914D\u7F6E\u540E\u518D\u64CD\u4F5C\u3002": "Server settings changed. Reload them on the server settings page before continuing.",
  "\u6709\u64CD\u4F5C\u6B63\u5728\u6267\u884C\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5\u3002": "An operation is in progress. Try again shortly.",
  "\u4EFB\u52A1\u4ECD\u5728\u6267\u884C\uFF0C\u8BF7\u6682\u7F13\u5347\u7EA7\u6216\u5207\u6362\u5DE5\u4F5C\u533A\u3002\u8BF7\u5148\u6682\u505C\u5B9E\u9A8C\u6216\u7B49\u5F85\u8C03\u4F18\u548C S0 \u4EFB\u52A1\u7ED3\u675F\u3002": "Tasks are still running. Before upgrading or switching workspaces, pause experiments or wait for tuning and S0 tasks to finish.",
  "AGH \u672C\u673A": "AGH host",
  "PAA_SSH_KEY \u65E0\u6548\uFF0C\u8BF7\u6307\u5B9A AGH \u4E3B\u673A\u4E0A\u7684\u79C1\u94A5\u7EDD\u5BF9\u8DEF\u5F84\u6216\u79FB\u9664\u6B64\u73AF\u5883\u53D8\u91CF\u3002": "Invalid PAA_SSH_KEY. Set it to the absolute path of a private key on the AGH host or remove the environment variable.",
  "\u5F53\u524D\u5DF2\u6709\u8FDE\u63A5\u6D4B\u8BD5\uFF0C\u8BF7\u7B49\u5F85\u5B8C\u6210\u3002": "A connection test is already running. Wait for it to finish.",
  "\u590D\u6838\u914D\u7F6E\u672A\u5B8C\u6210\uFF0C\u8BF7\u5237\u65B0\u540E\u68C0\u67E5\u3002": "Review setup is incomplete. Refresh and check the settings.",
  "\u6D4B\u8BD5\u56DE\u6267\u5DF2\u5931\u6548\uFF0C\u8BF7\u5237\u65B0\u914D\u7F6E\u3002": "The test result has expired. Refresh the settings.",
  "\u6709\u64CD\u4F5C\u6B63\u5728\u6267\u884C\uFF0C\u8BF7\u7A0D\u540E\u518D\u66F4\u65B0 AI \u914D\u7F6E\u3002": "An operation is in progress. Update the AI settings later.",
  "\u4EFB\u52A1\u4ECD\u5728\u6267\u884C\uFF0C\u8BF7\u5148\u6682\u505C\u5B9E\u9A8C\u6216\u7B49\u5F85\u4EFB\u52A1\u7ED3\u675F\u518D\u66F4\u65B0 AI \u914D\u7F6E\u3002": "Tasks are still running. Pause the experiment or wait for the tasks to finish before updating AI settings.",
  "\u65E0\u6CD5\u6838\u5B9E\u672C\u5730\u5B9E\u9A8C\u4EFB\u52A1\u662F\u5426\u7ED3\u675F\uFF0C\u672A\u5207\u6362\u670D\u52A1\u5668\u3002": "Could not verify whether local experiments have finished. The server was not switched.",
  "\u6709\u64CD\u4F5C\u6B63\u5728\u6267\u884C\uFF0C\u8BF7\u7A0D\u540E\u518D\u5207\u6362\u670D\u52A1\u5668\u3002": "An operation is in progress. Switch servers later.",
  "\u672A\u6536\u5230 L3 \u7AD9\u70B9\u68C0\u67E5\u7ED3\u679C\u3002": "No L3 site check results received.",
  "\u8FDC\u7A0B\u5B89\u88C5\u672A\u8FD4\u56DE\u6709\u6548\u7684\u5DE5\u4F5C\u533A\u8DEF\u5F84\u548C\u7248\u672C\u3002": "Remote installation did not return a valid workspace path and version.",
  "L3 \xB7 \u517C\u5BB9\u6027": "L3 \xB7 Compatibility",
  "\u5DF2\u6838\u5BF9\u5F15\u64CE\u3001\u63A8\u7406\u73AF\u5883\u4E0E\u5C01\u5B58\u8BC1\u636E\uFF0C\u6CBF\u7528 S0 \u548C\u539F\u5B9E\u9A8C\u76EE\u5F55\u3002\u6682\u505C\u7684\u5B9E\u9A8C\u53EF\u624B\u52A8\u7EED\u8DD1\u3002": "The engine, inference environment and sealed evidence passed verification. S0 and the original experiment directory will be reused. You can resume paused experiments manually.",
  "\u672A\u80FD\u9A8C\u8BC1\u539F\u7AD9\u70B9\u4E0E S0 \u7684\u7ED1\u5B9A\u3002": "Could not verify the link between the original site and S0.",
  "{0} \u5DF2\u4FDD\u7559\u5386\u53F2\u8BB0\u5F55\uFF0C\u8BF7\u91CD\u65B0\u6267\u884C S0 \u5E76\u786E\u8BA4\u5C01\u5B58\u3002": "{t0} History was kept. Run S0 again and confirm sealing.",
  "\u6B63\u5728\u5207\u6362\u670D\u52A1\u5668\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002": "Switching servers. Try again shortly.",
  "\u4EC5\u672C\u673A AGH \u6240\u6709\u8005\u53EF\u4EE5\u67E5\u770B\u6A21\u578B\u8D26\u6237\u3002": "Only the local AGH owner can view model accounts.",
  "\u6B63\u5728\u4F7F\u7528\u8BC4\u6D4B\u6570\u636E\uFF0C\u8BF7\u7A0D\u540E\u518D\u79FB\u9664\u3002": "Evaluation data is in use. Try removing it later.",
  "SSH \u5DF2\u65AD\u5F00\uFF0C\u8BF7\u5148\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883\u300D\u91CD\u65B0\u8FDE\u63A5\u3002": "SSH is disconnected. Reconnect in Server setup first.",
  "\u8BF7\u5148\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883\u300D\u914D\u7F6E\u670D\u52A1\u5668\u3002": "Configure a server in Server setup first.",
  "\u5F53\u524D L3 \u5DE5\u4F5C\u533A\u5C1A\u672A\u9A8C\u8BC1\uFF0C\u4EC5\u53EF\u67E5\u770B\u5386\u53F2\u8BB0\u5F55\u3002\u8BF7\u5728\u670D\u52A1\u5668\u73AF\u5883\u5B8C\u6210\u521D\u59CB\u5316\u3002": "The current L3 workspace is unverified. Only history is available. Finish initialization in Server setup.",
  "\u5DF2\u9009\u62E9 AGH \u540E\u53F0\u6A21\u578B\u3002": "AGH background model selected.",
  "\u8BF7\u5728\u670D\u52A1\u5668\u73AF\u5883\u9009\u62E9\u5E76\u6D4B\u8BD5 AGH \u6A21\u578B\u3002": "Select and test an AGH model in Server setup.",
  "\u5DF2\u9009\u62E9 OpenCode \u517C\u5BB9\u6A21\u5F0F\u3002": "OpenCode compatibility mode selected.",
  "\u8BF7\u68C0\u67E5 OpenCode \u6216\u5728\u670D\u52A1\u5668\u73AF\u5883\u5207\u6362\u4E3A AGH\u3002": "Check OpenCode or switch to AGH in Server setup.",
  "AGH \u540E\u53F0\u6A21\u578B": "AGH background model",
  "OpenCode \u517C\u5BB9\u6A21\u5F0F": "OpenCode compatibility mode",
  "\u8BF7\u5148\u5728\u670D\u52A1\u5668\u73AF\u5883\u6D4B\u8BD5\u5E76\u4FDD\u5B58 AGH \u6A21\u578B\uFF0C\u6216\u663E\u5F0F\u9009\u62E9 OpenCode \u517C\u5BB9\u6A21\u5F0F\u3002": "Test and save an AGH model in Server setup or explicitly select OpenCode compatibility mode first.",
  "\u65B0\u5EFA AGH \u5B9E\u9A8C\u5FC5\u987B\u660E\u786E\u6388\u6743\u53D1\u9001\u672C\u8F6E\u6E90\u7801\uFF0C\u5E76\u9009\u62E9\u81EA\u4E3B\u5F00\u53D1\u7684\u9884\u7B97\u548C\u8865\u4E01\u5BA1\u6279\u65B9\u5F0F\u3002": "To create an AGH experiment, explicitly allow sending this round\u2019s source code and choose an autonomous development budget and patch approval mode.",
  "\u81EA\u4E3B\u5F00\u53D1\u9700\u8981\u5DF2\u9009\u62E9\u7684 AGH \u6A21\u578B\u548C\u5DF2\u6FC0\u6D3B L3 \u7684\u53D7\u7BA1 SSH \u5DE5\u4F5C\u533A\u3002": "Autonomous development requires a selected AGH model and a managed SSH workspace with L3 enabled.",
  "\u6B64\u7B56\u7565\u9700\u8981 AGH \u540E\u53F0\u6A21\u578B\uFF0C\u8BF7\u5237\u65B0\u914D\u7F6E\u3002": "This strategy requires an AGH background model. Refresh the settings.",
  // SSH and remote checks
  "\u8BF7\u5728 AGH \u4E3B\u673A\u7684 Windows\u300C\u53EF\u9009\u529F\u80FD\u300D\u4E2D\u5B89\u88C5 OpenSSH \u5BA2\u6237\u7AEF\u3002": "Install OpenSSH Client under Windows Optional Features on the AGH host.",
  "\u8BF7\u5728 AGH \u4E3B\u673A\u5B89\u88C5 OpenSSH \u5BA2\u6237\u7AEF\u3002": "Install the OpenSSH client on the AGH host.",
  "\u54CD\u5E94\u8FC7\u5927\uFF0C\u8BF7\u68C0\u67E5\u767B\u5F55\u811A\u672C\u662F\u5426\u8F93\u51FA\u4E86\u989D\u5916\u5185\u5BB9\u3002": "The response is too large. Check the login script for extra output.",
  "\u68C0\u67E5\u8D85\u65F6\uFF0C\u8BF7\u786E\u8BA4\u7F51\u7EDC\u3001\u7AEF\u53E3\u548C\u670D\u52A1\u5668\u8D1F\u8F7D\u3002": "The check timed out. Check the network, port and server load.",
  "\u4E3B\u673A\u5BC6\u94A5\u672A\u53D7\u4FE1\u4EFB\u6216\u5DF2\u53D8\u66F4\u3002\u8BF7\u5411\u7BA1\u7406\u5458\u6838\u5BF9\u6307\u7EB9\u540E\uFF0C\u5728 AGH \u4E3B\u673A\u66F4\u65B0 known_hosts\u3002": "The host key is untrusted or has changed. Verify the fingerprint with your administrator before updating known_hosts on the AGH host.",
  "\u8BA4\u8BC1\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u7528\u6237\u540D\u3001\u5BC6\u94A5\u8DEF\u5F84\u4E0E\u6743\u9650\uFF0C\u786E\u8BA4\u53EF\u901A\u8FC7 SSH \u975E\u4EA4\u4E92\u767B\u5F55\u3002": "Authentication failed. Check the username, key path and permissions, and verify that non-interactive SSH login works.",
  "\u65E0\u6CD5\u89E3\u6790\u670D\u52A1\u5668\u5730\u5740\uFF0C\u8BF7\u68C0\u67E5\u4E3B\u673A\u540D\u548C DNS\u3002": "Could not resolve the server address. Check the hostname and DNS.",
  "\u65E0\u6CD5\u8FDE\u63A5\uFF0C\u8BF7\u68C0\u67E5\u670D\u52A1\u5668\u5730\u5740\u3001\u7AEF\u53E3\u3001\u9632\u706B\u5899\u548C SSH \u670D\u52A1\u3002": "Could not connect. Check the server address, port, firewall and SSH service.",
  "SSH \u4F1A\u8BDD\u5931\u8D25\uFF0C\u8BF7\u5728 AGH \u4E3B\u673A\u786E\u8BA4\u53EF\u901A\u8FC7 OpenSSH \u975E\u4EA4\u4E92\u8FDE\u63A5\u3002": "SSH session failed. Verify that non-interactive OpenSSH login works from the AGH host.",
  "SSH \u8FDE\u63A5": "SSH connection",
  "\u767B\u5F55\u54CD\u5E94\u5F02\u5E38\uFF0C\u8BF7\u68C0\u67E5\u8FDC\u7AEF\u767B\u5F55\u811A\u672C\u7684\u989D\u5916\u8F93\u51FA\u3002": "Unexpected login response. Check the remote login script for extra output.",
  "\u5DF2\u901A\u8FC7\u4E3B\u673A\u5BC6\u94A5\u9A8C\u8BC1\u548C\u975E\u4EA4\u4E92\u767B\u5F55\u3002": "Host key verification and non-interactive login succeeded.",
  "\u8FDC\u7AEF\u68C0\u67E5": "Remote check",
  "\u8BF7\u5B89\u88C5 Python 3.12 \u5E76\u786E\u8BA4 python3 \u5728 PATH \u4E2D\u3002": "Install Python 3.12 and make sure python3 is on PATH.",
  "\u68C0\u67E5\u4E2D\u65AD\uFF0C\u8BF7\u786E\u8BA4\u8FDC\u7AEF python3 \u53EF\u7528\u3001\u8D1F\u8F7D\u6B63\u5E38\u4E14\u4F1A\u8BDD\u672A\u65AD\u5F00\u3002": "The check was interrupted. Verify that python3 is available on the server, the load is normal and the session is still connected.",
  "\u65E0\u6CD5\u89E3\u6790\u7ED3\u679C\uFF0C\u8BF7\u68C0\u67E5\u8FDC\u7AEF Python \u548C\u767B\u5F55\u811A\u672C\u3002": "Could not parse the results. Check Python and the login script on the server.",
  "\u670D\u52A1\u5668\u8FD4\u56DE\u4E86\u65E0\u6548\u7684\u68C0\u67E5\u7ED3\u679C\u3002": "The server returned invalid check results.",
  "\u64CD\u4F5C\u672A\u5B8C\u6210\uFF0C\u8BF7\u6838\u5BF9\u6587\u4EF6\u683C\u5F0F\u3001\u7248\u672C\u548C\u76EE\u5F55\u6743\u9650\u3002": "The operation did not finish. Check the file format, version and directory permissions.",
  "\u7ED3\u679C\u8FC7\u5927\uFF0C\u8BF7\u7F29\u5C0F\u76EE\u5F55\u8303\u56F4\u3002": "The result is too large. Narrow the directory scope.",
  "\u8FDC\u7AEF\u7F3A\u5C11 python3\uFF0C\u8BF7\u5728 SSH \u975E\u4EA4\u4E92\u73AF\u5883\u4E2D\u51C6\u5907 Python 3.12\u3002": "python3 is missing on the server. Make Python 3.12 available to non-interactive SSH sessions.",
  "\u8FDC\u7A0B\u68C0\u67E5\u672A\u5B8C\u6210\uFF0C\u8BF7\u6838\u5BF9 Python 3.12\u3001Git \u548C\u6587\u4EF6\u6743\u9650\u3002": "The remote check did not finish. Check Python 3.12, Git and file permissions.",
  "\u5DE5\u5177\u8FD4\u56DE\u683C\u5F0F\u5F02\u5E38\uFF0C\u8BF7\u68C0\u67E5\u767B\u5F55\u811A\u672C\u662F\u5426\u6709\u591A\u4F59\u8F93\u51FA\u3002": "Unexpected tool output format. Check the login script for extra output.",
  "\u672A\u6536\u5230\u6709\u6548\u7684\u6267\u884C\u7ED3\u679C\u3002": "No valid execution result received.",
  // Workspace, releases and experiments
  "\u4E0E\u5F53\u524D\u6267\u884C\u73AF\u5883\u4E0D\u5171\u7528\u5DF2\u9A8C\u8BC1\u7684 S0 \u548C\u5B9E\u9A8C\u76EE\u5F55\u3002\u4EC5\u53EF\u67E5\u770B\u8BB0\u5F55\u548C\u4E0B\u8F7D\u5DF2\u6709\u4EA4\u4ED8\u7269\u3002": "This version does not share the current environment\u2019s verified S0 and experiment directory. You can only view records and download existing deliverables.",
  "\u5F53\u524D\u5B9E\u9A8C\u76EE\u5F55\u4E0D\u662F\u5DF2\u9A8C\u8BC1\u7684\u7528\u6237\u5DE5\u4F5C\u533A\uFF0C\u65E0\u6CD5\u67E5\u627E\u5386\u53F2\u7248\u672C\u3002": "The current experiment directory is not a verified user workspace. Previous versions cannot be found.",
  "\u5386\u53F2\u7248\u672C\u4EC5\u652F\u6301\u67E5\u770B\u5F53\u524D\u6258\u7BA1 SSH \u5DE5\u4F5C\u533A\u3002": "Previous versions are available only for the current managed SSH workspace.",
  "\u672A\u627E\u5230\u6B64\u5DE5\u4F5C\u533A\u7684\u5386\u53F2\u7248\u672C\u3002": "No previous version found for this workspace.",
  "\u5386\u53F2\u5217\u8868\u683C\u5F0F\u65E0\u6548\u3002": "Invalid history list format.",
  "\u5DE5\u4F5C\u533A\u3001\u7248\u672C\u6216\u5B9E\u9A8C\u8F93\u51FA\u76EE\u5F55\u4E0E\u5B89\u88C5\u8BB0\u5F55\u4E0D\u4E00\u81F4\u3002": "The workspace, version or experiment output directory differs from the installation record.",
  "\u5411\u5BFC\u7AD9\u70B9\u3001\u53C2\u8003\u5B9E\u9A8C\u6216\u5C01\u5B58\u6807\u8BC6\u4E0E\u539F\u5B89\u88C5\u8BB0\u5F55\u4E0D\u5339\u914D\u3002": "The wizard site, reference experiment or seal ID does not match the original installation record.",
  "\u672A\u6536\u5230\u4E0E\u539F\u59CB\u7ED1\u5B9A\u4E00\u81F4\u7684 S0 \u5C01\u5B58\u6821\u9A8C\u7ED3\u679C\u3002": "No S0 seal verification result matched the original binding.",
  "\u670D\u52A1\u5668\u3001\u63A8\u7406\u73AF\u5883\u3001\u7AD9\u70B9\u6216\u5B9E\u9A8C\u8DEF\u5F84\u5DF2\u53D8\u5316\uFF0C\u4E0D\u80FD\u6CBF\u7528\u539F S0\u3002": "The server, inference environment, site or experiment path changed. The original S0 cannot be reused.",
  "SGLang \u6E90\u7801\u3001\u63D0\u4EA4\u6216\u89E3\u91CA\u5668\u5DF2\u53D8\u5316\u3002\u8BF7\u5728\u670D\u52A1\u5668\u73AF\u5883\u4E2D\u91CD\u65B0\u68C0\u6D4B\u5E76\u521D\u59CB\u5316\uFF0C\u786E\u8BA4\u540E\u518D\u8C03\u4F18\u3002": "The SGLang source, commit or interpreter changed. Run detection and initialization again in Server setup and confirm before tuning.",
  "\u5185\u7F6E\u5F15\u64CE\u4E0E\u53D1\u5E03\u7248\u672C\u7684\u6458\u8981\u4E0D\u7B26\uFF0C\u5DF2\u505C\u6B62\u4E0A\u4F20\u3002": "The bundled engine digest does not match the release. Upload stopped.",
  "\u8FDC\u7A0B\u90E8\u7F72\u672A\u901A\u8FC7\u5B8C\u6574\u6027\u6821\u9A8C\u3002": "Remote deployment failed the integrity check.",
  "L3 \xB7 \u53C2\u8003\u5B9E\u9A8C": "L3 \xB7 Reference experiment",
  "\u521D\u59CB\u5316\u540E\u53EF\u7528\u7B2C 4 \u6B65\u5411\u5BFC\u751F\u6210\u7AD9\u70B9\u5E76\u6267\u884C S0\uFF0C\u5DF2\u6709\u7AD9\u70B9\u53EF\u586B\u9AD8\u7EA7\u8DEF\u5F84\u3002\u4E0D\u5F71\u54CD L1 / L2\u3002": "After initialization, use step 4 of the wizard to generate a site and run S0. For an existing site, enter its path in advanced settings. L1 and L2 are unaffected.",
  "\u8FD0\u884C\u5668\u672A\u521D\u59CB\u5316\u6216\u7248\u672C\u5DF2\u66F4\u65B0\uFF0C\u8BF7\u4ECE\u670D\u52A1\u5668\u73AF\u5883\u91CD\u65B0\u521D\u59CB\u5316\u3002": "The runner is not initialized or its version changed. Initialize it again in Server setup.",
  "\u8FD0\u884C\u5668\u6216\u516C\u5F00\u76EE\u5F55\u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u5728\u670D\u52A1\u5668\u73AF\u5883\u4E2D\u91CD\u65B0\u68C0\u6D4B\u3002": "Runner or public catalog verification failed. Run detection again in Server setup.",
  "\u8BE5\u6570\u636E\u96C6\u53EA\u6709 {0} \u6761\u8BF7\u6C42\uFF0C\u8BF7\u8C03\u6574\u56DE\u653E\u6570\u91CF\u3002": "Not enough requests in this dataset (available: {0}). Reduce the replay count.",
  "\u670D\u52A1\u5668\u672A\u786E\u8BA4\u8BC4\u6D4B\u6570\u636E\u6458\u8981\u3002": "The server did not confirm the evaluation data digest.",
  "\u8BF7\u5148\u4ECE\u670D\u52A1\u5668\u73AF\u5883\u521D\u59CB\u5316\u5F53\u524D\u7248\u672C\u7684\u5DE5\u4F5C\u533A\u3002": "Initialize the workspace for the current version in Server setup first.",
  "\u672A\u627E\u5230\u4E0E\u5DF2\u786E\u8BA4\u6458\u8981\u5BF9\u5E94\u7684\u5C01\u5B58\u8BB0\u5F55\uFF0C\u8BF7\u5237\u65B0\u540E\u91CD\u8BD5\u3002": "No sealed record matches the confirmed digest. Refresh and try again.",
  "\u65E0\u6CD5\u786E\u8BA4\u8FDC\u7AEF\u4EFB\u52A1\u72B6\u6001\uFF0C\u672A\u5207\u6362\u670D\u52A1\u5668\u3002": "Could not verify remote task status. The server was not switched.",
  "\u6DF1\u5EA6\u5B9E\u9A8C\u9700\u8981\u5148\u914D\u7F6E\u5E76\u9A8C\u8BC1\u7AD9\u70B9\u548C S0 \u53C2\u8003\u5B9E\u9A8C\u3002": "Configure and verify the site and S0 reference experiment before starting a deep optimization experiment.",
  "\u8BF7\u5148\u4ECE\u670D\u52A1\u5668\u73AF\u5883\u521D\u59CB\u5316 SGLang \u8FD0\u884C\u5668\u3002": "Initialize the SGLang runner in Server setup first.",
  "\u6E90\u7801\u786E\u8BA4": "Source verification",
  "\u6A21\u578B\u3001\u89E3\u91CA\u5668\u6216\u7A7A\u95F2\u663E\u5361\u5DF2\u53D8\u5316\uFF0C\u8BF7\u5237\u65B0\u8C03\u4F18\u8D44\u6E90\u3002": "The model, interpreter or available GPUs changed. Refresh tuning resources.",
  "\u4EE3\u7406\u4F9D\u636E\u7528\u6237\u6388\u6743\uFF1AAGH \u540E\u53F0\u6A21\u578B\u590D\u6838\u5F53\u524D S3 \u8BC1\u636E\u3002": "With your authorization, the agent uses the AGH background model to review the current S3 evidence.",
  "\u6838\u5BF9\u5019\u9009\u6765\u6E90\u5931\u8D25": "Could not verify the candidate source",
  "\u5DF2\u6709\u4EFB\u52A1\u6216\u6682\u505C\u8BB0\u5F55\uFF0C\u4FDD\u7559\u73B0\u573A\u3002": "A task or pause record already exists. The current state was preserved.",
  "S6 \u542F\u52A8\u524D\u68C0\u67E5\u672A\u901A\u8FC7\uFF0C\u8BF7\u6838\u5BF9\u539F\u914D\u7F6E\u3001\u9A71\u52A8\u548C\u63A8\u7406 Python \u8DEF\u5F84\u3002": "S6 preflight checks failed. Check the original settings, driver and inference Python path.",
  "\u4EFB\u52A1\u4E2D\u65AD\uFF0C\u505C\u6B62\u81EA\u52A8\u63A8\u8FDB\u5E76\u4FDD\u7559\u73B0\u573A": "Task interrupted. Automatic execution stopped and the current state was preserved.",
  "S4 \u5B58\u5728\u672A\u5B8C\u6210\u6D4B\u91CF\uFF0C\u4E0D\u80FD\u8F6C\u5F55\u56FE\u8986\u76D6\u3002": "S4 measurements are incomplete. Graph coverage cannot be transcribed.",
  "\u4EFB\u52A1\u914D\u7F6E\u5DF2\u53D8\u5316\uFF0C\u505C\u6B62\u542F\u52A8": "Task settings changed. Launch stopped.",
  // Evaluation data
  "\u8BF7\u63D0\u4F9B 1 \u81F3 10000 \u6761\u8BF7\u6C42\u3002": "Provide 1 to 10,000 requests.",
  "\u7B2C {0} \u6761\u8BF7\u6C42\uFF1A{1}": "Request {0}: {t1}",
  "\u8BF7\u4EC5\u63D0\u4F9B prompt\u3001question \u6216 messages \u4E2D\u7684\u4E00\u79CD\u8F93\u5165\u3002": "Provide exactly one input: prompt, question or messages.",
  "\u63D0\u793A\u8BCD\u4E0D\u80FD\u4E3A\u7A7A\u6216\u5305\u542B\u65E0\u6548\u5B57\u7B26\u3002": "The prompt must not be empty or contain invalid characters.",
  "messages \u5FC5\u987B\u662F\u4EE5 user \u6D88\u606F\u7ED3\u5C3E\u7684\u6570\u7EC4\u3002": "messages must be an array ending with a user message.",
  "\u6D88\u606F\u9700\u542B\u5408\u6CD5 role \u548C\u975E\u7A7A\u6587\u672C content\u3002": "Each message must have a valid role and nonempty text in content.",
  "\u5185\u7F6E GSM8K \u8D44\u6E90\u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u91CD\u65B0\u5B89\u88C5\u63D2\u4EF6\u3002": "Bundled GSM8K resource verification failed. Reinstall the plugin.",
  "\u4E0A\u4F20\u5206\u7247\u957F\u5EA6\u6216\u7F16\u7801\u4E0D\u6B63\u786E\uFF0C\u8BF7\u91CD\u65B0\u4E0A\u4F20\u3002": "Invalid upload chunk length or encoding. Upload the file again.",
  "\u6587\u4EF6\u5206\u7247\u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u91CD\u65B0\u4E0A\u4F20\u3002": "File chunk verification failed. Upload the file again.",
  "\u6570\u636E\u89E3\u538B\u6216 JSON \u89E3\u6790\u5931\u8D25\uFF0C\u8BF7\u91CD\u65B0\u4E0A\u4F20\u3002": "Data decompression or JSON parsing failed. Upload the file again.",
  "\u4E0A\u4F20\u6570\u636E\u4E0E\u5DF2\u5BA1\u6279\u7684\u6458\u8981\u3001\u6570\u91CF\u6216\u957F\u5EA6\u4E0D\u4E00\u81F4\u3002": "The uploaded data does not match the approved digest, count or length.",
  "\u542B\u672A\u6388\u6743\u7684\u8BC4\u6D4B\u5B57\u6BB5\uFF0C\u672A\u4FDD\u5B58\u3002": "The data contains unauthorized evaluation fields and was not saved.",
  "\u4E0A\u4F20\u4F1A\u8BDD\u5931\u6548\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9\u6587\u4EF6\u3002": "The upload session expired. Select the file again.",
  "\u6587\u4EF6\u6216\u5206\u7247\u987A\u5E8F\u53D1\u751F\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u4E0A\u4F20\u3002": "The file or chunk order changed. Upload the file again.",
  "\u6700\u591A\u4FDD\u5B58 {0} \u4E2A\u4E0A\u4F20\u6570\u636E\u96C6\uFF0C\u8BF7\u5148\u79FB\u9664\u4E0D\u7528\u7684\u6570\u636E\u3002": "You can save up to {0} uploaded datasets. Remove unused datasets first.",
  "\u5F53\u524D\u7528\u6237\u6CA1\u6709\u8BE5\u8BC4\u6D4B\u6570\u636E\u96C6\uFF0C\u8BF7\u5237\u65B0\u540E\u91CD\u8BD5\u3002": "This evaluation dataset is not available to the current user. Refresh and try again.",
  "\u8BC4\u6D4B\u6570\u636E\u5DF2\u53D8\u5316\uFF0C\u8BF7\u79FB\u9664\u540E\u91CD\u65B0\u4E0A\u4F20\u3002": "Evaluation data changed. Remove it and upload it again.",
  "\u672A\u627E\u5230\u5F53\u524D\u7528\u6237\u7684\u4E0A\u4F20\u6570\u636E\u96C6\u3002": "Uploaded dataset not found for the current user.",
  // AGH models and review results
  "\u8BF7\u7531\u672C\u673A AGH \u6240\u6709\u8005\u9009\u62E9\u5E76\u6D4B\u8BD5\u6A21\u578B\u3002": "Ask the local AGH owner to select and test a model.",
  "\u5E95\u5EA7\u6A21\u578B\u6D4B\u8BD5\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u6A21\u578B\u8D26\u6237\u53CA\u63D2\u4EF6\u4FE1\u4EFB\u3002": "AGH model test failed. Check the model account and plugin trust settings.",
  "\u672C\u5B9E\u9A8C\u5DF2\u8FBE\u540E\u53F0\u6A21\u578B\u8C03\u7528\u6B21\u6570\u6216\u9884\u8BA1\u7528\u91CF\u4E0A\u9650\uFF0C\u5DF2\u505C\u6B62\u53D1\u9001\u3002": "This experiment reached its background model request or estimated usage limit. No more requests will be sent.",
  "AGH \u6A21\u578B\u4E0A\u4E0B\u6587\u6216\u8F93\u51FA\u989D\u5EA6\u4E0D\u8DB3\uFF0C\u8BF7\u9009\u62E9\u5BB9\u91CF\u66F4\u5927\u7684\u6A21\u578B\u3002": "The AGH model\u2019s context window or output limit is too small. Select a model with a higher limit.",
  "\u672C\u8F6E AGH \u6A21\u578B\u8C03\u7528\u6B21\u6570\u6216\u9884\u8BA1\u7528\u91CF\u5DF2\u8FBE\u4E0A\u9650\uFF0C\u672A\u63D0\u4EA4\u7ED3\u679C\u3002": "This round reached its AGH model request or estimated usage limit. No result was submitted.",
  "AGH \u672A\u8FD4\u56DE\u5B8C\u6574\u6709\u6548\u7684\u672C\u8F6E\u6750\u6599\u5206\u6790\uFF0C\u5DF2\u505C\u6B62\u3002": "AGH did not return a complete, valid analysis of this round\u2019s materials. Processing stopped.",
  "AGH \u8FD4\u56DE\u7684 JSON \u4E0D\u5B8C\u6574\u6216\u683C\u5F0F\u9519\u8BEF\u3002": "AGH returned incomplete or malformed JSON.",
  "AGH \u590D\u6838\u4E0D\u5F97\u63D0\u4EA4\u5F00\u53D1\u8BF7\u6C42\u6216\u4E2D\u95F4\u7ED3\u679C\u3002": "AGH reviews cannot submit development requests or intermediate results.",
  "AGH \u5206\u9875\u590D\u6838\u53D1\u73B0\u963B\u65AD\u8BC1\u636E\uFF0C\u4E0D\u80FD\u901A\u8FC7\u3002": "AGH found blocking evidence during page-by-page review. Approval is not possible.",
  "\u7533\u8BF7\u6309\u9700\u8865\u91C7\u5FC5\u987B\u83B7\u672C\u8F6E\u6388\u6743\u5E76\u5B8C\u6574\u8BFB\u53D6 context/hotspots.json\u3002": "On-demand capture requires authorization for this round and a full read of context/hotspots.json.",
  "AGH \u5FC5\u987B\u5355\u72EC\u63D0\u4EA4\u5B8C\u6574\u8349\u7A3F\u3001\u6682\u505C\u539F\u56E0\u6216\u6709\u6548\u7684\u8865\u91C7\u7533\u8BF7\uFF0C\u6587\u4EF6\u5185\u5BB9\u987B\u4E3A\u975E\u7A7A\u5B57\u7B26\u4E32\u3002": "AGH must submit exactly one of the following: a complete draft, a reason to pause or a valid request for extra capture. File contents must be nonempty strings.",
  "AGH \u8BF7\u6C42\u7684\u6587\u4EF6\u6216\u7EED\u8BFB\u4F4D\u7F6E\u65E0\u6548\uFF0C\u7981\u6B62\u8D8A\u754C\u6216\u91CD\u590D\u8BFB\u53D6\u3002": "AGH requested an invalid file or read offset. Out-of-bounds and repeated reads are not allowed.",
  "\u5F00\u53D1\u6750\u6599\u7F3A\u5931\u6216\u6587\u4EF6\u8DEF\u5F84\u65E0\u6548\u3002": "Development materials are missing or the file path is invalid.",
  "AGH \u4EFB\u52A1\u7C7B\u578B\u6216\u63D0\u793A\u8BCD\u65E0\u6548\u3002": "Invalid AGH task type or prompt.",
  "\u6240\u9009\u6A21\u578B\u5DF2\u4E0D\u5728 AGH \u8D26\u6237\u5217\u8868\u4E2D\uFF0C\u8BF7\u5237\u65B0\u5E76\u91CD\u65B0\u9009\u62E9\u3002": "The selected model is no longer listed in AGH accounts. Refresh and select a model again.",
  "\u8BF7\u5728 AGH \u91CD\u65B0\u4FE1\u4EFB\u63D2\u4EF6\u7684\u6A21\u578B\u8C03\u7528\u6743\u9650\u3002": "Reauthorize the plugin to call models in AGH.",
  "AGH \u6A21\u578B\u8C03\u7528\u5DF2\u53D6\u6D88\u3002": "AGH model request canceled.",
  "AGH \u6A21\u578B\u8C03\u7528\u8D85\u65F6\uFF0C\u672A\u91C7\u7528\u672C\u6B21\u7ED3\u679C\u3002": "The AGH model request timed out. The result was discarded.",
  "AGH \u6A21\u578B\u672A\u8FD4\u56DE\u5B8C\u6574\u3001\u6709\u6548\u7684\u7ED3\u679C\u3002": "The AGH model did not return a complete, valid result.",
  "AGH \u5F00\u53D1\u8FDE\u7EED 10 \u5206\u949F\u65E0\u6709\u6548\u8FDB\u5C55\u3002": "AGH development made no progress for 10 minutes.",
  "\u6A21\u578B\u8F93\u51FA\u88AB\u622A\u65AD\uFF0C\u672A\u91C7\u7528\u672C\u6B21\u7ED3\u679C\u3002\u8BF7\u9009\u62E9\u8F93\u51FA\u4E0A\u9650\u66F4\u9AD8\u7684\u6A21\u578B\u3002": "The model output was truncated and discarded. Choose a model with a higher output limit.",
  "AGH \u65E0\u6CD5\u767B\u8BB0\u6A21\u578B\u7528\u91CF\u6216\u9884\u7B97\u4E0D\u8DB3\uFF0C\u672A\u53D1\u51FA\u8BF7\u6C42\u3002": "AGH could not record model usage or the budget was insufficient. The request was not sent.",
  "AGH \u6A21\u578B\u8BF7\u6C42\u53D7\u9650\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002": "AGH model rate limit reached. Try again later.",
  "AGH \u6A21\u578B\u8C03\u7528\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u8D26\u6237\u3001\u989D\u5EA6\u548C\u6A21\u578B\u4E0A\u4E0B\u6587\u9650\u5236\u3002": "AGH model request failed. Check the account, quota and model context limit.",
  "\u8BE5\u6A21\u578B\u8D26\u6237\u7F3A\u5C11\u51ED\u636E\uFF0C\u8BF7\u5728 AGH \u7684\u6A21\u578B\u8D26\u6237\u8BBE\u7F6E\u4E2D\u8865\u5168\u3002": "Credentials are missing for this model account. Add them in AGH model account settings.",
  "\u5F53\u524D AGH \u4E0D\u652F\u6301\u540E\u53F0\u6A21\u578B\uFF0C\u8BF7\u5347\u7EA7\u5E95\u5EA7\u5E76\u91CD\u65B0\u4FE1\u4EFB\u63D2\u4EF6\u3002": "This version of AGH does not support background models. Upgrade AGH and trust the plugin again.",
  "\u8BF7\u6C42\u8D85\u51FA AGH \u6A21\u578B\u63A5\u53E3\u9650\u5236\uFF0C\u672A\u53D1\u51FA\u8BF7\u6C42\u3002": "The request exceeded AGH model API limits and was not sent.",
  "AGH \u540E\u53F0\u6A21\u578B\u4E0D\u53EF\u7528\uFF0C\u8BF7\u68C0\u67E5\u5E95\u5EA7\u7248\u672C\u3001\u63D2\u4EF6\u4FE1\u4EFB\u548C\u6A21\u578B\u8D26\u6237\u3002": "AGH background model unavailable. Check the AGH version, plugin trust settings and model account.",
  "\u65E0\u6548\u7684\u6A21\u578B\u4EFB\u52A1\u3002": "Invalid model task.",
  "\u6A21\u578B\u6216\u670D\u52A1\u5668\u914D\u7F6E\u5DF2\u53D8\u5316\uFF0C\u672C\u8F6E\u5DF2\u505C\u6B62\u3002": "Model or server settings changed. This round stopped.",
  "\u6A21\u578B\u5DF2\u54CD\u5E94\uFF0C\u4F46\u56DE\u590D\u4E0E\u672C\u6B21\u6D4B\u8BD5\u7801\u4E0D\u5339\u914D\u3002\u672A\u4FDD\u5B58\u914D\u7F6E\uFF0C\u8BF7\u91CD\u65B0\u6D4B\u8BD5\u6216\u66F4\u6362\u6A21\u578B\u3002": "The model responded, but the reply did not match this test code. Settings were not saved. Test again or choose a different model.",
  // OpenCode and DeepSeek
  "\u8BF7\u586B\u5199\u6709\u6548\u7684 DeepSeek API Key\uFF08\u4EE5 sk- \u5F00\u5934\uFF09\u3002": "Enter a valid DeepSeek API key starting with sk-.",
  "\u8BF7\u901A\u8FC7 HTTPS \u6216 localhost \u8BBF\u95EE AGH \u540E\u518D\u63D0\u4EA4\u5BC6\u94A5\u3002": "Access AGH over HTTPS or localhost before submitting the key.",
  "\u65E0\u6CD5\u9A8C\u8BC1 OpenCode\uFF0C\u8BF7\u68C0\u67E5 AGH \u4E3B\u673A\u76EE\u5F55\u6743\u9650\u3002": "Could not verify OpenCode. Check directory permissions on the AGH host.",
  "OpenCode \u4E0B\u8F7D\u5931\u8D25\u3002": "OpenCode download failed.",
  "OpenCode \u5B89\u88C5\u5305\u8FC7\u5927\u3002": "The OpenCode package is too large.",
  "\u5F53\u524D AGH \u4E3B\u673A\u5E73\u53F0\u4E0D\u652F\u6301\u81EA\u52A8\u5B89\u88C5 OpenCode\u3002": "Automatic OpenCode installation is not supported on this AGH host platform.",
  "OpenCode \u5B89\u88C5\u76EE\u5F55\u4E0D\u53EF\u7528\uFF0C\u8BF7\u68C0\u67E5 AGH \u4E3B\u673A\u76EE\u5F55\u6743\u9650\u3002": "The OpenCode installation directory is unavailable. Check directory permissions on the AGH host.",
  "OpenCode \u4E0B\u8F7D\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5 AGH \u4E3B\u673A\u5230 registry.npmjs.org \u7684\u7F51\u7EDC\u8FDE\u63A5\u548C\u78C1\u76D8\u7A7A\u95F4\u3002": "OpenCode download failed. Check the AGH host\u2019s connection to registry.npmjs.org and available disk space.",
  "OpenCode \u5B89\u88C5\u5305\u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5\u3002": "OpenCode package verification failed. Try again.",
  "OpenCode \u89E3\u538B\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5 AGH \u4E3B\u673A\u7684 tar \u548C\u78C1\u76D8\u7A7A\u95F4\u3002": "OpenCode extraction failed. Check tar and available disk space on the AGH host.",
  "OpenCode \u7A0B\u5E8F\u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5\u3002": "OpenCode executable verification failed. Try again.",
  "OpenCode \u5B89\u88C5\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5 AGH \u4E3B\u673A\u76EE\u5F55\u6743\u9650\u3002": "OpenCode installation failed. Check directory permissions on the AGH host.",
  "DeepSeek \u62D2\u7EDD\u4E86 API Key\uFF0C\u8BF7\u68C0\u67E5\u5BC6\u94A5\u662F\u5426\u6B63\u786E\u6216\u5DF2\u5931\u6548\u3002": "DeepSeek rejected the API key. Check that the key is correct and has not expired.",
  "DeepSeek \u8D26\u6237\u4F59\u989D\u4E0D\u8DB3\uFF0C\u8BF7\u5145\u503C\u540E\u91CD\u8BD5\u3002": "Insufficient DeepSeek balance. Add funds and try again.",
  "DeepSeek \u62D2\u7EDD\u8BBF\u95EE\uFF0C\u8BF7\u68C0\u67E5\u8D26\u6237\u4E0E\u6A21\u578B\u6743\u9650\u3002": "DeepSeek denied access. Check the account and model permissions.",
  "DeepSeek \u8BF7\u6C42\u8FC7\u4E8E\u9891\u7E41\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002": "DeepSeek rate limit reached. Try again later.",
  "OpenCode \u8C03\u7528\u5DF2\u53D6\u6D88\u6216\u8D85\u65F6\u3002": "The OpenCode request was canceled or timed out.",
  "OpenCode \u672A\u6B63\u5E38\u5B8C\u6210\uFF0C\u8BF7\u68C0\u67E5 DeepSeek API Key \u548C\u7F51\u7EDC\u8FDE\u63A5\u3002": "OpenCode did not finish successfully. Check the DeepSeek API key and network connection.",
  "\u5BC6\u94A5\u63D0\u4EA4\u5DF2\u5931\u6548\u6216\u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u91CD\u65B0\u8F93\u5165\u3002": "The key submission expired or failed verification. Enter the key again.",
  "\u51ED\u636E\u5DF2\u66F4\u65B0\uFF0C\u4F46\u65E7\u7684\u672C\u673A\u4FDD\u62A4\u6587\u4EF6\u65E0\u6CD5\u6E05\u7406\uFF0C\u8BF7\u68C0\u67E5\u76EE\u5F55\u6743\u9650\u3002": "Credentials were updated, but the old local protection file could not be removed. Check directory permissions.",
  "OpenCode \u590D\u6838\u672A\u5B8C\u6210\uFF0C\u8BF7\u91CD\u65B0\u6D4B\u8BD5\u8FDE\u63A5\u5E76\u6838\u5BF9\u914D\u7F6E\u3002": "OpenCode review did not finish. Retest the connection and check the settings.",
  "DeepSeek \u672A\u8FD4\u56DE\u9884\u671F\u6D4B\u8BD5\u7ED3\u679C\uFF0C\u8BF7\u68C0\u67E5\u6A21\u578B\u6743\u9650\u540E\u91CD\u8BD5\u3002": "DeepSeek did not return the expected test result. Check model permissions and try again.",
  "\u5BC6\u94A5\u4E0D\u5B58\u5728\u3001\u5DF2\u8FC7\u671F\u6216\u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u91CD\u65B0\u8F93\u5165 DeepSeek API Key\u3002": "The key is missing, expired or failed verification. Enter the DeepSeek API key again.",
  "\u5B89\u88C5\u6216\u6D4B\u8BD5\u8FDE\u63A5\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5 AGH \u4E3B\u673A\u7F51\u7EDC\u540E\u91CD\u8BD5\u3002": "Installation or the connection test timed out. Check the AGH host\u2019s network and try again.",
  "OpenCode \u6D4B\u8BD5\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5 AGH \u4E3B\u673A\u7F51\u7EDC\u3001DeepSeek \u5BC6\u94A5\u53CA\u8D26\u6237\u4F59\u989D\u3002": "OpenCode test failed. Check the AGH host\u2019s network, DeepSeek key and account balance.",
  "\u672A\u80FD\u5B8C\u6210\u5BC6\u94A5\u66F4\u65B0\uFF0C\u8BF7\u68C0\u67E5 AGH \u7528\u6237\u76EE\u5F55\u6743\u9650\u5E76\u5237\u65B0\u914D\u7F6E\u3002": "Could not finish updating the key. Check AGH user directory permissions and refresh the settings."
};

// src/locales/environment.js
var environment_default = {
  "\u8FDC\u7AEF Python": "Remote Python",
  "python3 \u7248\u672C\u8FC7\u4F4E\uFF0C\u8BF7\u5B89\u88C5 Python 3.12\u3002": "python3 is too old. Install Python 3.12.",
  "\u5B9E\u9A8C\u8F93\u51FA": "Experiment output",
  "\u4E0D\u80FD\u628A\u65B0\u4EFB\u52A1\u5199\u5165\u53EA\u8BFB\u53C2\u8003\u5B9E\u9A8C\u76EE\u5F55\u3002": "New tasks cannot write to the read-only reference experiment directory.",
  "\u76EE\u5F55\u5177\u5907\u5199\u5165\u6743\u9650\u3002": "The directory is writable.",
  "\u76EE\u5F55\u5C1A\u672A\u521B\u5EFA\uFF0C\u6700\u8FD1\u7684\u5DF2\u6709\u7236\u76EE\u5F55\u5177\u5907\u5199\u5165\u6743\u9650\u3002": "The directory does not exist yet. Its nearest existing parent is writable.",
  "\u8BF7\u786E\u8BA4\u76EE\u6807\u662F\u76EE\u5F55\u4E14\u6709\u5199\u5165\u548C\u8FDB\u5165\u6743\u9650\uFF0C\u6216\u5176\u5DF2\u6709\u7236\u76EE\u5F55\u5141\u8BB8\u521B\u5EFA\u76EE\u5F55\u3002": "Make sure you can enter and write to the target directory, or create it in its parent directory.",
  "\u65E0\u6CD5\u89E3\u6790\u76EE\u5F55\uFF0C\u8BF7\u68C0\u67E5\u6743\u9650\u4E0E\u7B26\u53F7\u94FE\u63A5\u3002": "Cannot resolve the directory. Check permissions and symlinks.",
  "\u8FDC\u7AEF\u7CFB\u7EDF": "Remote OS",
  "\u5B9E\u9A8C\u9A71\u52A8\u9700\u8981 Linux \u670D\u52A1\u5668\u3002": "The experiment driver requires a Linux server.",
  "\u5F53\u524D\u4E3A Python {0}\uFF0C\u8BF7\u5C06 python3 \u914D\u7F6E\u4E3A 3.12\u3002": "Found Python {0}. Set python3 to Python 3.12.",
  "nvidia-smi \u53EF\u89C1 {0} \u5F20\u5361\uFF0C\u672A\u68C0\u67E5\u7A7A\u95F2\u72B6\u6001\u3002": "nvidia-smi sees {0} GPU(s). Availability was not checked.",
  "\u8BF7\u68C0\u67E5 NVIDIA \u9A71\u52A8\u3001nvidia-smi \u548C\u8BBE\u5907\u6743\u9650\u3002": "Check the NVIDIA driver, nvidia-smi, and device permissions.",
  "\u5E38\u89C4\u9A71\u52A8": "Standard driver",
  "\u5168\u6307\u6807\u9A71\u52A8": "All-metrics driver",
  "\u5E38\u89C4\u9A71\u52A8 Git": "Standard driver Git repository",
  "\u5168\u6307\u6807\u9A71\u52A8 Git": "All-metrics driver Git repository",
  "\u539F\u7248\u9A71\u52A8\u5DE5\u5177\u4E0E\u4E0D\u542B\u989D\u5916\u6570\u636E\u7684 kb/ \u76EE\u5F55": "original driver tools and a kb/ directory with no extra data",
  "{0}\u3001\u539F\u7248\u9A71\u52A8\u5DE5\u5177\u4E0E\u4E0D\u542B\u989D\u5916\u6570\u636E\u7684 kb/ \u76EE\u5F55\u3001templates/": "{0}, original driver tools, a kb/ directory with no extra data, and templates/",
  "{0}\u3001\u539F\u7248\u9A71\u52A8\u5DE5\u5177\u4E0E\u4E0D\u542B\u989D\u5916\u6570\u636E\u7684 kb/ \u76EE\u5F55": "{0}, original driver tools, and a kb/ directory with no extra data",
  "\u539F\u7248\u9A71\u52A8\u5DE5\u5177\u4E0E\u4E0D\u542B\u989D\u5916\u6570\u636E\u7684 kb/ \u76EE\u5F55\u3001templates/": "original driver tools, a kb/ directory with no extra data, and templates/",
  "\u5165\u53E3\u3001\u6A21\u677F\u76EE\u5F55\u4E0E\u9A71\u52A8\u5DE5\u5177\u53EF\u8BFB\u3002": "The entry point, template directory, and driver tools are readable.",
  "\u7F3A\u5C11\u6216\u65E0\u6CD5\u8BFB\u53D6\uFF1A{0}": "Missing or unreadable: {t0}",
  "\u53EF\u8BFB\u53D6 HEAD\uFF0C\u672A\u68C0\u67E5\u5DE5\u4F5C\u6811\u6539\u52A8\u3002": "HEAD is readable. Working tree changes were not checked.",
  "\u8BF7\u5B89\u88C5 Git \u5E76\u4FDD\u7559\u53EF\u8BFB\u53D6\u5F53\u524D\u63D0\u4EA4\u7684\u5B8C\u6574\u5DE5\u4F5C\u6811\u3002": "Install Git and keep a complete working tree with a readable current commit.",
  "\u5DF2\u6838\u5BF9 905 \u6761\u516C\u5F00\u7ECF\u9A8C\u53CA\u79BB\u7EBF\u67E5\u8BE2\u7A0B\u5E8F\u3002": "Verified 905 public knowledge entries and the offline search tool.",
  "\u8BF7\u68C0\u67E5\u9A71\u52A8\u540C\u7EA7\u7684 knowledge \u76EE\u5F55\u3001\u516C\u5F00\u5FEB\u7167\u548C\u67E5\u8BE2\u811A\u672C\u3002": "Check the knowledge directory alongside the driver, the public snapshot, and the search script.",
  "\u5DF2\u627E\u5230 S0 \u6240\u9700\u6587\u4EF6\u3002": "Found the files required for S0.",
  "\u7AD9\u70B9 JSON": "Site JSON",
  "\u5DF2\u8BFB\u53D6\u7AD9\u70B9\u914D\u7F6E\u3002": "Site configuration loaded.",
  "\u8BF7\u63D0\u4F9B\u53EF\u8BFB\u3001\u975E\u7A7A\u4E14\u4E0D\u8D85\u8FC7 2 MiB \u7684 JSON \u5BF9\u8C61\u3002": "Provide a readable, nonempty JSON object no larger than 2 MiB.",
  "\u53C2\u8003 GSM8K": "Reference GSM8K",
  "\u51BB\u7ED3\u8BB0\u5F55\u4E2D\u7684\u9898\u76EE\u3001\u4EFB\u52A1\u548C\u8BC4\u5206\u7A0B\u5E8F\u53EF\u8BFB\u3002": "The questions, tasks, and grader in the frozen record are readable.",
  "\u8BF7\u68C0\u67E5 S0 \u9009\u62E9\u8BB0\u5F55\u53CA\u5176\u4E2D\u7684 quality \u6587\u4EF6\u8DEF\u5F84\u3002": "Check the S0 selection record and the file paths under quality.",
  "S0 \u5C01\u5B58\u6821\u9A8C": "S0 seal verification",
  "\u53C2\u8003\u7AD9\u70B9\u3001GSM8K \u9009\u62E9\u3001\u8D1F\u8F7D\u3001\u63A2\u9488\u4E0E\u8D28\u91CF\u6587\u4EF6\u7B26\u5408\u5C01\u5B58\u8BB0\u5F55\u3002\u672A\u6821\u9A8C\u672C\u8F6E\u5206\u5361\u3002": "The reference site, GSM8K selection, workload, probes, and quality files match the sealed record. GPU allocation for this round was not checked.",
  "\u8BF7\u6838\u5BF9 S0 \u767B\u8BB0\u3001GSM8K \u534F\u8BAE\u53CA freeze.json \u4E2D\u7684\u6587\u4EF6\u6458\u8981\u3002\u5355\u9879\u68C0\u67E5\u9650 128 MiB\u3002": "Check the S0 registration, GSM8K protocol, and file hashes in freeze.json. Each check is limited to 128 MiB.",
  "\u7AD9\u70B9\u53C2\u6570": "Site parameters",
  "GPU \u6570\u91CF\u3001\u5F20\u91CF\u5E76\u884C\u53C2\u6570\u548C TPOT \u76EE\u6807\u5DF2\u914D\u7F6E\u3002": "GPU count, tensor parallelism, and the TPOT target are configured.",
  "\u8BF7\u4F7F\u7528\u6B63\u5F0F\u6A21\u677F\u5E76\u68C0\u67E5 gpus\u3001server.args\u3001server.env \u548C gates\u3002": "Use the official template and check gpus, server.args, server.env, and gates.",
  "\u63A8\u7406\u865A\u62DF\u73AF\u5883": "Inference virtual environment",
  "\u89E3\u91CA\u5668\u53EF\u6267\u884C\u4E14\u5B58\u5728 pyvenv.cfg\u3002": "The interpreter is executable and pyvenv.cfg is present.",
  "\u89E3\u91CA\u5668\u53EF\u6267\u884C\u4E14\u5B58\u5728 pyvenv.cfg\u3002 ninja\uFF1A{0}": "The interpreter is executable and pyvenv.cfg is present. ninja: {t0}",
  "\u8BF7\u68C0\u67E5 python \u7EDD\u5BF9\u8DEF\u5F84\u548C\u865A\u62DF\u73AF\u5883\u3002": "Check the absolute path to python and the virtual environment.",
  "\u63A8\u7406\u4F9D\u8D56": "Inference dependencies",
  "\u627E\u5230 PyTorch\u3001NumPy\u3001Transformers \u5305\u6587\u4EF6\uFF0C\u672A\u6267\u884C\u5BFC\u5165\u3002": "Found PyTorch, NumPy, and Transformers package files without importing them.",
  "\u8BF7\u68C0\u67E5\u865A\u62DF\u73AF\u5883\u5185\u7684 PyTorch\u3001NumPy \u548C Transformers \u5B89\u88C5\u3002": "Check the PyTorch, NumPy, and Transformers installations in the virtual environment.",
  "\u542F\u52A8\u6A21\u5757\u53EF\u8BFB\uFF0C\u6E90\u7801\u8DEF\u5F84\u53CA v0.5.22 \u63D0\u4EA4\u4E0E\u53C2\u8003\u8BB0\u5F55\u4E00\u81F4\u3002": "The launch module is readable. The source path and v0.5.22 commit match the reference record.",
  "\u8BF7\u68C0\u67E5 sglang.path\u3001pythonpath\u3001Git \u63D0\u4EA4\u53CA\u53C2\u8003\u6E90\u7801\u8BB0\u5F55\u3002": "Check sglang.path, pythonpath, the Git commit, and the reference source record.",
  "\u7AD9\u70B9\u6A21\u578B": "Site model",
  "\u914D\u7F6E\u3001\u6743\u91CD\u6216\u7D22\u5F15\u3001\u5206\u8BCD\u5668\u53CA\u5BF9\u8BDD\u6A21\u677F\u53EF\u89C1\u3002": "Found the configuration, weights or index, tokenizer, and chat template.",
  "\u8BF7\u68C0\u67E5 stack.model.path\u3001\u914D\u7F6E\u3001\u6743\u91CD\u3001\u5206\u8BCD\u5668\u53CA\u5BF9\u8BDD\u6A21\u677F\u3002": "Check stack.model.path, the configuration, weights, tokenizer, and chat template.",
  "\u7AD9\u70B9 GSM8K": "Site GSM8K",
  "\u9898\u76EE\u3001\u4EFB\u52A1\u548C\u8BC4\u5206\u7A0B\u5E8F\u53EF\u8BFB\u3002": "The questions, tasks, and grader are readable.",
  "\u8BF7\u68C0\u67E5 quality.inputs\u3001tasks\u3001grader \u7684\u7EDD\u5BF9\u8DEF\u5F84\u548C\u8BFB\u53D6\u6743\u9650\u3002": "Check the absolute paths and read permissions for quality.inputs, tasks, and grader.",
  "nsys \u5177\u5907\u6267\u884C\u6743\u9650\uFF0C\u672A\u542F\u52A8\u91C7\u96C6\u3002": "nsys is executable. No profiling was started.",
  "\u8BF7\u68C0\u67E5 nsys \u7EDD\u5BF9\u8DEF\u5F84\u4E0E\u6267\u884C\u6743\u9650\u3002": "Check the absolute path and execute permissions for nsys.",
  "\u6743\u91CD\u7D22\u5F15\u65E0\u6548\u6216\u8D85\u8FC7 2 MiB": "The weight index is invalid or exceeds 2 MiB",
  "\u6743\u91CD\u7D22\u5F15\u5305\u542B\u65E0\u6548\u5206\u7247\u540D": "The weight index contains an invalid shard name",
  "\u5206\u7247\u6570\u8D85\u8FC7\u68C0\u6D4B\u4E0A\u9650\uFF081024\uFF09": "The shard count exceeds the inspection limit of 1,024",
  "\u7F3A\u5C11\u3001\u65E0\u6CD5\u8BFB\u53D6\u6216\u4E0D\u5B8C\u6574\u7684 safetensors \u6743\u91CD\u6216\u5206\u7247": "safetensors weights or shards are missing, unreadable, or incomplete",
  "\u65E0\u6CD5\u8BBF\u95EE\u6743\u91CD\u6587\u4EF6": "Cannot access the weight files",
  "\u672A\u58F0\u660E": "Not specified",
  "\u9700\u8981\u53EF\u8BFB\u7684 config.json\uFF08\u542B model_type\uFF09\uFF0C\u4E0D\u652F\u6301\u7B26\u53F7\u94FE\u63A5\u76EE\u5F55": "A readable config.json with model_type is required. Symlinked directories are not supported",
  "\u7F3A\u5C11\u6216\u65E0\u6CD5\u8BFB\u53D6\u5206\u8BCD\u5668": "The tokenizer is missing or unreadable",
  "\u5DF2\u68C0\u67E5\u914D\u7F6E\u3001\u5206\u8BCD\u5668\u4E0E\u6743\u91CD\u6587\u4EF6\uFF0C\u672A\u52A0\u8F7D\u6A21\u578B": "Checked the configuration, tokenizer, and weights without loading the model",
  "\u8BF7\u4F7F\u7528\u89C4\u8303\u7684\u7EDD\u5BF9\u8DEF\u5F84\u3002": "Use a canonical absolute path.",
  "\u9700\u8981 Linux \u670D\u52A1\u5668\u3002": "A Linux server is required.",
  "Python {0}\uFF08\u90E8\u7F72\u9700\u8981 3.12\uFF09": "Python {0} (deployment requires 3.12)",
  "\u672A\u627E\u5230\u53EF\u7528\u7684\u7CFB\u7EDF Git\u3002": "No usable system Git installation found.",
  "\u8BF7\u4F7F\u7528\u89C4\u8303\u7684\u6E90\u7801\u7EDD\u5BF9\u8DEF\u5F84\u3002": "Use a canonical absolute path to the source code.",
  "\u5171\u4EAB\u4EE3\u7801\u6388\u6743\u9700\u8981\u660E\u786E\u6307\u5B9A\u6E90\u7801\u548C\u76EE\u6807\u7EDD\u5BF9\u8DEF\u5F84\u3002": "To authorize shared code, specify absolute paths for both the source and the target.",
  "\u8BF7\u6307\u5B9A\u6258\u7BA1\u76EE\u5F55\u5916\u53EF\u6267\u884C\u7684 Linux Python\u3002": "Specify an executable Linux Python interpreter outside the managed directory.",
  "ninja\uFF08JIT\uFF09": "ninja (JIT)",
  "\u53EF\u7F16\u8F91\u5B89\u88C5": "Editable install",
  "\u6E90\u7801": "Source code",
  "\u7248\u672C\u672A\u77E5": "Unknown version",
  "\u53EF\u7F16\u8F91\u5B89\u88C5\uFF1A{0}\uFF08{1}\uFF09": "Editable install: {0} ({t1})",
  "\u6E90\u7801\uFF1A{0}\uFF08{1}\uFF09": "Source code: {0} ({t1})",
  "\u6307\u5B9A\u6E90\u7801\u65E0\u6548\u3002\u8BF7\u586B\u5199\u6A21\u578B\u548C\u6258\u7BA1\u76EE\u5F55\u5916\u7684\u4ED3\u5E93\u6839\u76EE\u5F55\u6216 python \u76EE\u5F55\uFF0C\u786E\u8BA4 sglang/__init__.py \u548C launch_server.py \u53EF\u8BFB\uFF0C\u6E90\u7801\u5305\u5185\u6CA1\u6709\u7279\u6B8A\u6587\u4EF6\u6216\u5141\u8BB8\u6240\u6709\u4EBA\u5199\u5165\u7684\u6587\u4EF6\u3002": "Invalid source code. Specify the repository root or python directory outside the model and managed directories. Make sure sglang/__init__.py and launch_server.py are readable and the source package contains no special or world-writable files.",
  "\u672A\u53D1\u73B0 SGLang\uFF0C\u8BF7\u6307\u5B9A\u5B89\u88C5\u73AF\u5883\u6216\u6E90\u7801\u76EE\u5F55\u3002": "SGLang not found. Specify the installation environment or source directory.",
  "\u79BB\u7EBF\u57FA\u51C6\u6A21\u5757": "Offline benchmark module",
  "\u672A\u627E\u5230 sglang.bench_one_batch \u6216 sglang.benchmark.one_batch\uFF0C\u65E0\u6CD5\u8C03\u4F18\u3002": "Cannot tune: neither sglang.bench_one_batch nor sglang.benchmark.one_batch was found.",
  "\u672A\u627E\u5230\u5B8C\u6574\u7684 torch \u5305\u548C\u7248\u672C\u5143\u6570\u636E\u3002": "No complete torch package with version metadata found.",
  "\u4E0D\u80FD\u4F7F\u7528\u6A21\u578B\u76EE\u5F55\u5185\u7684\u89E3\u91CA\u5668": "The interpreter cannot be inside the model directory",
  "\u4E0D\u80FD\u4F7F\u7528\u6E90\u7801\u4ED3\u5E93\u5185\u7684\u6A21\u578B\u76EE\u5F55": "The model directory cannot be inside the source repository",
  "\u6A21\u578B\u6587\u4EF6": "Model files",
  "\u57FA\u7840\u68C0\u67E5\u901A\u8FC7 {0} / {1}\uFF08\u4EC5\u68C0\u67E5\u6307\u5B9A\u76EE\u5F55\u6216\u5E38\u7528\u8DEF\u5F84\u53CA\u4E00\u7EA7\u5B50\u76EE\u5F55\uFF09\u3002": "{0} / {1} passed basic checks. Only the specified directory or common paths and their immediate subdirectories were checked.",
  "\u672A\u53D1\u73B0\u6A21\u578B\u914D\u7F6E\uFF0C\u8BF7\u6307\u5B9A\u672C\u5730\u6A21\u578B\u6216\u5176\u7236\u76EE\u5F55\u3002": "No model configuration found. Specify a local model directory or its parent.",
  "CUDA \u9A71\u52A8": "CUDA driver",
  "\u9A71\u52A8\u652F\u6301\u6700\u9AD8 CUDA {0}\uFF0C\u672A\u6267\u884C\u8FD0\u884C\u65F6\u6D4B\u8BD5\u3002": "The driver supports up to CUDA {0}. No runtime test was run.",
  "\u65E0\u6CD5\u4ECE nvidia-smi \u786E\u8BA4\u9A71\u52A8\u7684 CUDA \u652F\u6301\u3002": "Cannot determine CUDA driver support from nvidia-smi.",
  "\u6309\u8BBE\u5907\u53EF\u89C1\u6027\u9650\u5236\u68C0\u6D4B\u5230 {0} \u5F20\uFF0C\u7A7A\u95F2 {1} \u5F20\u3002\u5360\u7528\u4E0D\u660E\u6216\u542F\u7528 MIG \u65F6\u4E0D\u8C03\u4F18\u3002": "Visible GPUs: {0}. Idle: {1}. Tuning is disabled when usage is unknown or MIG is enabled.",
  "\u8BF7\u68C0\u67E5 nvidia-smi\u3001\u8BBE\u5907\u6743\u9650\u53CA CUDA_VISIBLE_DEVICES / NVIDIA_VISIBLE_DEVICES\u3002": "Check nvidia-smi, device permissions, and CUDA_VISIBLE_DEVICES / NVIDIA_VISIBLE_DEVICES.",
  "\u63A8\u7406\u8DEF\u5F84\u4E0D\u89C4\u8303\uFF0C\u65E0\u6CD5\u9759\u6001\u68C0\u67E5 ninja\u3002": "Cannot check ninja statically. The inference path is not canonical.",
  "\u5305\u7248\u672C {0}": "package version {0}",
  "{0} \u6709\u6267\u884C\u6743\u9650\uFF0C{1}\u3002\u672A\u8FD0\u884C\u547D\u4EE4\uFF0C\u53EF\u5728 L3 \u4F9D\u8D56\u68C0\u67E5\u4E2D\u9A8C\u8BC1\u5B9E\u9645\u7248\u672C\u3002": "{0} is executable ({t1}). No command was run. Use the L3 dependency check to verify the actual version.",
  "{0} \u4E0D\u53EF\u6267\u884C": "{0} is not executable",
  "\u63A8\u7406 PATH \u4E2D\u672A\u627E\u5230 ninja": "ninja was not found on the inference PATH",
  "{0}\uFF08\u63A8\u7406\u73AF\u5883\u5305\u7248\u672C {1}\uFF09": "{t0} (inference package version {1})",
  "{0}\u3002\u9700\u8981 JIT \u65F6\u8BF7\u5728\u63A8\u7406\u73AF\u5883\u5B89\u88C5 ninja \u5E76\u68C0\u67E5\u6267\u884C\u6743\u9650\uFF0C\u518D\u7528 L3 \u9A8C\u8BC1\u7248\u672C\u3002": "{t0}. If you need JIT, install ninja in the inference environment, check execute permissions, then verify the version with L3.",
  "\u8BF7\u68C0\u67E5\u63A8\u7406 Python \u7684\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4E0D\u80FD\u5305\u542B\u5192\u53F7\u6216\u6362\u884C\u3002": "Check the absolute path to the inference Python interpreter. Colons and line breaks are not allowed.",
  "\u90E8\u7F72\u5185\u5BB9\u6216\u6743\u9650\u5DF2\u53D8\u5316\uFF0C\u5DF2\u4FDD\u7559\u539F\u7248\u672C\u3002\u8BF7\u68C0\u67E5\u8FDC\u7AEF\u5DE5\u4F5C\u533A\u3002": "Deployment files or permissions changed. The original version was kept. Check the remote workspace.",
  "\u5DE5\u4F5C\u533A\u5FC5\u987B\u662F\u5F53\u524D\u7528\u6237\u79C1\u6709\u7684\u771F\u5B9E\u76EE\u5F55\uFF08\u6743\u9650 0700\uFF09\uFF0C\u4E0D\u80FD\u662F\u7B26\u53F7\u94FE\u63A5\u3002": "The workspace must be a real directory private to the current user (mode 0700), not a symlink.",
  "\u516C\u5F00\u7ECF\u9A8C\u76EE\u5F55\u4E0E\u53D1\u5E03\u5FEB\u7167\u4E0D\u7B26\u3002": "The public knowledge catalog does not match the release snapshot.",
  "\u5185\u7F6E\u5F15\u64CE\u5305\u65E0\u6548\u3002\u8BF7\u91CD\u65B0\u5B89\u88C5\u63D2\u4EF6\u3002": "Invalid bundled engine package. Reinstall the plugin.",
  "\u90E8\u7F72\u5305\u5927\u5C0F\u8D85\u51FA\u9650\u5236\u3002": "The deployment package exceeds the size limit.",
  "\u90E8\u7F72\u5305\u7F16\u7801\u65E0\u6548\u3002": "Invalid deployment package encoding.",
  "\u90E8\u7F72\u5305\u4E3A\u7A7A\u6216\u8D85\u51FA\u9650\u5236\u3002": "The deployment package is empty or exceeds the limit.",
  "\u90E8\u7F72\u5305\u4E0E\u6240\u9009\u7248\u672C\u7684 SHA-256 \u4E0D\u7B26\u3002": "The deployment package does not match the SHA-256 hash of the selected version.",
  "\u9700\u8981 Git \u548C\u5B8C\u6574\u7684\u5185\u7F6E\u5F15\u64CE\u63D0\u4EA4\u3002": "Git and the complete bundled engine commit are required.",
  "\u5185\u7F6E\u9A71\u52A8\u4E0E Git \u63D0\u4EA4\u4E0D\u4E00\u81F4\u3002": "The bundled driver does not match the Git commit.",
  "\u65E0\u6CD5\u542F\u52A8\u9694\u79BB\u7684 Python 3.12 \u6216\u89E3\u6790\u8C03\u4F18\u7A0B\u5E8F\u3002\u8BF7\u68C0\u67E5\u8FD0\u884C\u73AF\u5883\u3002": "Cannot start isolated Python 3.12 or parse the tuner. Check the runtime environment.",
  "\u65E0\u6CD5\u89E3\u6790\u516C\u5F00\u7ECF\u9A8C\u67E5\u8BE2\u7A0B\u5E8F\u6216\u5185\u7F6E\u9A71\u52A8\u3002": "Cannot parse the public knowledge search tool or the bundled driver.",
  "\u5F53\u524D\u7248\u672C\u5C1A\u672A\u90E8\u7F72\u3002": "The current version has not been deployed.",
  "\u6B63\u5728\u90E8\u7F72\u5176\u4ED6\u7248\u672C\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002": "Another version is being deployed. Try again later.",
  "\u8C03\u4F18\u7A0B\u5E8F\u65E0\u6548\u3002": "Invalid tuner.",
  "\u90E8\u7F72\u5305\u65E0\u6548\u3002": "Invalid deployment package.",
  "\u672A\u77E5\u90E8\u7F72\u64CD\u4F5C\u3002": "Unknown deployment operation.",
  "\u90E8\u7F72\u8BF7\u6C42\u5305\u542B\u672A\u77E5\u5B57\u6BB5\u3002": "The deployment request contains unknown fields.",
  "\u90E8\u7F72\u6807\u8BC6\u65E0\u6548\u3002": "Invalid deployment ID.",
  "\u90E8\u7F72\u9700\u8981 Python 3.12\u3002": "Deployment requires Python 3.12.",
  "\u8BF7\u5148\u5B89\u88C5 Git\u3002": "Install Git first.",
  "\u90E8\u7F72\u5305\u683C\u5F0F\u65E0\u6548\u6216\u5185\u5BB9\u4E0D\u5B8C\u6574\u3002": "The deployment package is malformed or incomplete.",
  "\u65E0\u6CD5\u8BBF\u95EE\u90E8\u7F72\u6587\u4EF6\u3002\u8BF7\u68C0\u67E5\u8FDC\u7AEF\u76EE\u5F55\u6743\u9650\u3001\u53EF\u7528\u7A7A\u95F4\u548C\u6587\u4EF6\u5B8C\u6574\u6027\u3002": "Cannot access deployment files. Check remote directory permissions, free space, and file integrity.",
  "\u7248\u672C\u4E0E\u9A71\u52A8": "Version and drivers",
  "\u5DF2\u6838\u5BF9\u5F15\u64CE\u3001Git \u63D0\u4EA4\u4E0E\u4E24\u5957\u9A71\u52A8\u3002": "Verified the engine, Git commit, and both drivers.",
  "\u5DF2\u6838\u5BF9 905 \u6761\u516C\u5F00\u7ECF\u9A8C\u3001\u6765\u6E90\u4FE1\u606F\u4E0E\u79BB\u7EBF\u67E5\u8BE2\u7A0B\u5E8F\u3002": "Verified 905 public knowledge entries, their sources, and the offline search tool.",
  "\u8C03\u4F18\u7A0B\u5E8F": "Tuner",
  "\u5DF2\u6838\u5BF9\u9694\u79BB\u7684 Python 3.12 \u4E0E\u8C03\u4F18\u7A0B\u5E8F\u3002": "Verified isolated Python 3.12 and the tuner.",
  "\u8FDC\u7AEF\u90E8\u7F72": "Remote deployment",
  "\u65E0\u6CD5\u5B89\u5168\u786E\u8BA4\u8FDC\u7AEF\u4EFB\u52A1\u72B6\u6001\uFF0C\u8BF7\u68C0\u67E5\u5DE5\u4F5C\u533A\u8DEF\u5F84\u548C\u6743\u9650\u3002": "Cannot safely verify remote task status. Check the workspace path and permissions.",
  "\u8F6F\u94FE\u63A5\u6307\u5411\u654F\u611F\u76EE\u5F55\u3001\u6A21\u578B\u6216\u53D7\u4FDD\u62A4\u6587\u4EF6": "The symlink points to a sensitive directory, model, or protected file",
  "\u8F6F\u94FE\u63A5\u5FAA\u73AF\u6216\u94FE\u63A5\u5C42\u6570\u8FC7\u591A": "Symlink loop or too many levels of symlinks",
  "\u8F6F\u94FE\u63A5\u8DEF\u5F84\u4E2D\u5305\u542B\u975E\u76EE\u5F55": "A component of the symlink path is not a directory",
  "\u8F6F\u94FE\u63A5\u89E3\u6790\u4E0D\u4E00\u81F4": "The symlink resolves inconsistently",
  "\u8F6F\u94FE\u63A5\u5F62\u6210\u76EE\u5F55\u5FAA\u73AF": "The symlink creates a directory loop",
  "\u8F6F\u94FE\u63A5\u6307\u5411\u53D7\u4FDD\u62A4\u8DEF\u5F84\u6216\u8303\u56F4\u8FC7\u5927": "The symlink points to a protected path or covers too broad a scope",
  "\u8F6F\u94FE\u63A5\u76EE\u6807\u4E0D\u662F\u666E\u901A\u6587\u4EF6\u6216\u76EE\u5F55": "The symlink target is not a regular file or directory",
  "\u8F6F\u94FE\u63A5\u76EE\u6807\u5141\u8BB8\u6240\u6709\u4EBA\u5199\u5165": "The symlink target is world-writable",
  "\u5171\u4EAB\u76EE\u6807\u8DEF\u5F84\u8FC7\u957F\u6216\u6388\u6743\u8303\u56F4\u8FC7\u5927": "The shared target path is too long or the authorization scope is too broad",
  "\u4ED3\u5E93\u5916\u5171\u4EAB\u4EE3\u7801\u9700\u660E\u786E\u6388\u6743": "Shared code outside the repository requires explicit authorization",
  "\u68C0\u6D4B\u671F\u95F4\u8F6F\u94FE\u63A5\u53D1\u751F\u53D8\u5316": "The symlink changed during inspection",
  "\u8F6F\u94FE\u63A5\u5DF2\u5931\u6548\uFF0C\u76EE\u6807\u4E0D\u5B58\u5728": "Broken symlink: the target does not exist",
  "\u8F6F\u94FE\u63A5\u5FAA\u73AF": "Symlink loop",
  "\u8F6F\u94FE\u63A5\u76EE\u6807\u4E0D\u53EF\u8BFB\u3001\u4E0D\u5B89\u5168\u6216\u8D85\u51FA\u626B\u63CF\u9650\u5236": "The symlink target is unreadable, unsafe, or exceeds scan limits",
  "\u5171\u4EAB\u76EE\u5F55\u5305\u542B\u654F\u611F\u6587\u4EF6": "The shared directory contains sensitive files",
  "\u6E90\u7801\u76EE\u5F55\u5FAA\u73AF\u6216\u5D4C\u5957\u8FC7\u6DF1": "The source directory contains a loop or is nested too deeply",
  "\u6E90\u7801\u5305\u542B\u7279\u6B8A\u6587\u4EF6\u6216\u5141\u8BB8\u6240\u6709\u4EBA\u5199\u5165\u7684\u8DEF\u5F84": "The source contains special files or world-writable paths",
  "\u539F\u5DE5\u4F5C\u533A\u7684\u7248\u672C\u6E05\u5355\u4E0E\u5DF2\u4FDD\u5B58\u6458\u8981\u4E0D\u7B26\u3002": "The original workspace release manifest does not match the saved hash.",
  "\u539F\u5DE5\u4F5C\u533A\u7684\u5F15\u64CE\u7248\u672C\u4E0D\u53D7\u652F\u6301\u3002": "The engine version in the original workspace is not supported.",
  "\u539F\u5DE5\u4F5C\u533A\u7684\u5F15\u64CE\u7248\u672C\u3001\u9A71\u52A8\u3001\u8FD0\u884C\u5668\u6216\u89E3\u91CA\u5668\u672A\u901A\u8FC7\u5B8C\u6574\u6027\u6821\u9A8C\u3002": "Integrity checks failed for the original engine version, driver, runner, or interpreter.",
  "\u539F\u5B9E\u9A8C\u8F93\u51FA\u8DEF\u5F84\u5305\u542B\u7B26\u53F7\u94FE\u63A5\u3002": "The original experiment output path contains symlinks.",
  "\u539F\u5B9E\u9A8C\u8F93\u51FA\u76EE\u5F55\u4E0D\u53EF\u5199\u3002": "The original experiment output directory is not writable.",
  "\u53C2\u8003\u7AD9\u70B9\u4E0E\u539F S0 \u7684\u5DE5\u4F5C\u533A\u3001\u89E3\u91CA\u5668\u6216\u542F\u52A8\u53C2\u6570\u4E0D\u4E00\u81F4\u3002": "The reference site differs from the original S0 workspace, interpreter, or launch arguments.",
  "\u6A21\u578B\u6743\u91CD\u3001\u914D\u7F6E\u3001\u5206\u8BCD\u5668\u6216\u6A21\u677F\u5DF2\u53D8\u5316\u3002": "The model weights, configuration, tokenizer, or template changed.",
  "SGLang \u6E90\u7801\u4E0E\u539F S0 \u4E0D\u4E00\u81F4\u3002": "The SGLang source differs from the original S0 source.",
  "\u63A8\u7406\u89E3\u91CA\u5668\u6216 Nsight Systems \u5DF2\u53D8\u5316\u3002": "The inference interpreter or Nsight Systems changed.",
  "\u63A8\u7406\u73AF\u5883\u4F9D\u8D56\u7248\u672C\u4E0E\u539F S0 \u4E0D\u4E00\u81F4\u3002": "Inference dependency versions differ from the original S0 versions.",
  "\u65E0\u6548\u7684\u5C01\u5B58\u6821\u9A8C\u8BF7\u6C42\u3002": "Invalid seal verification request.",
  "\u5C01\u5B58\u8BB0\u5F55\u4E0D\u5C5E\u4E8E\u5F53\u524D\u5DE5\u4F5C\u533A\u3002": "The sealed record belongs to another workspace.",
  "S0 \u7AD9\u70B9\u6216\u53C2\u8003\u8DEF\u5F84\u5DF2\u53D8\u5316\u3002": "The S0 site or reference path changed.",
  "\u65E0\u6CD5\u6838\u5B9E\u539F\u7248\u672C\u3001S0 \u8BC1\u636E\u6216\u8FD0\u884C\u73AF\u5883\uFF0C\u8BF7\u68C0\u67E5\u6587\u4EF6\u4E0E\u6743\u9650\u3002": "Cannot verify the original version, S0 evidence, or runtime environment. Check files and permissions.",
  "\u5386\u53F2\u8BB0\u5F55\u6587\u4EF6\u4E0D\u53EF\u91CD\u5B9A\u5411": "History files cannot be redirected",
  "\u5386\u53F2\u5B9E\u9A8C\u4E0D\u5B58\u5728": "Past experiment not found",
  "\u8BFB\u53D6\u5386\u53F2\u5B9E\u9A8C\u5931\u8D25": "Failed to read the past experiment",
  "\u5386\u53F2\u5B9E\u9A8C\u6CA1\u6709\u8BE5\u8F6E\u4EE3\u7801\u3002": "No code is available for this round of the past experiment.",
  "\u5386\u53F2\u5B9E\u9A8C\u76EE\u5F55\u4E0E\u5F53\u524D\u7528\u6237\u4E0D\u5339\u914D\u3002": "The past experiment directory does not match the current user.",
  "\u5386\u53F2\u5B9E\u9A8C\u76EE\u5F55\u7684\u6240\u6709\u8005\u6216\u6743\u9650\u4E0D\u5B89\u5168\u3002": "The past experiment directory has unsafe ownership or permissions.",
  "\u63A8\u8FDB\u5668\u4E0D\u5728\u8FD0\u884C\uFF0C\u8BF7\u5148\u5237\u65B0\u5B9E\u9A8C\u3002": "The driver is not running. Refresh the experiment first.",
  "\u5386\u53F2\u5B9E\u9A8C\u53EA\u53EF\u67E5\u770B\u3002": "Past experiments are read-only.",
  "\u8BF7\u4F7F\u7528\u539F AGH \u914D\u7F6E\u7EE7\u7EED\u5B9E\u9A8C\uFF1B\u81EA\u4E3B\u5F00\u53D1\u7684 S3 \u53EA\u80FD\u901A\u8FC7\u5019\u9009\u5BA1\u6279\u63A8\u8FDB\u3002": "Resume the experiment with the original AGH configuration. Autonomous S3 development can advance only through candidate approval.",
  "{0} \u6267\u884C\u8D85\u65F6\uFF0C\u8BF7\u6838\u5BF9\u8FDC\u7AEF\u8FDB\u7A0B\u548C\u65E5\u5FD7\uFF1A{1}": "{0} timed out. Check the remote process and log: {1}",
  "{0} \u6267\u884C\u5931\u8D25\uFF08{1}\uFF09\uFF0C\u8BF7\u67E5\u770B\u8FDC\u7AEF\u65E5\u5FD7\uFF1A{2}": "{0} failed (exit code {1}). Check the remote log: {2}",
  "\u5F53\u524D\u73AF\u5883\u672A\u901A\u8FC7 L3 \u68C0\u6D4B\u3002": "The current environment failed L3 checks.",
  "\u6A21\u578B\u3001\u8BC4\u6D4B\u8F93\u5165\u6216\u670D\u52A1\u5668\u73AF\u5883\u5DF2\u7ECF\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u68C0\u6D4B\u5E76\u786E\u8BA4\u3002": "The model, evaluation inputs, or server environment changed. Run the checks again and confirm.",
  "\u6240\u9009 GPU \u6B63\u88AB\u5176\u4ED6\u8C03\u4F18\u4EFB\u52A1\u5360\u7528\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002": "Another tuning task is using the selected GPU. Try again later.",
  "\u521D\u59CB\u5316\u672A\u5B8C\u6210\uFF08{0}\uFF09\uFF0C\u8BF7\u6838\u5BF9\u8FDC\u7AEF\u73AF\u5883\u548C\u65E5\u5FD7\u3002": "Initialization did not finish ({0}). Check the remote environment and logs.",
  "\u5DE5\u4F5C\u533A\u6B63\u5728\u6267\u884C\u5176\u4ED6\u521D\u59CB\u5316\u64CD\u4F5C\u3002": "Another initialization is in progress in this workspace.",
  "\u9996\u6B21 S0 \u9700\u8981 Linux GPU \u670D\u52A1\u5668\u3002": "The first S0 run requires a Linux GPU server.",
  "\u5DE5\u4F5C\u533A\u89E3\u91CA\u5668\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u521D\u59CB\u5316\u3002": "The workspace interpreter changed. Initialize the workspace again.",
  "\u5DE5\u4F5C\u533A\u8FD0\u884C\u5668\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u521D\u59CB\u5316\u3002": "The workspace runner changed. Initialize the workspace again.",
  "S0 \u72B6\u6001\u6216\u914D\u7F6E\u5DF2\u53D8\u5316\uFF0C\u8BF7\u5237\u65B0\u540E\u590D\u6838\u672C\u6B21\u5B9E\u6D4B\u7ED3\u679C\u3002": "S0 status or configuration changed. Refresh and review the measurements again.",
  "\u7AD9\u70B9\u6A21\u677F\u4E0E\u672C\u6B21\u53C2\u8003\u5B9E\u9A8C\u4E0D\u4E00\u81F4\uFF0C\u4E0D\u80FD\u542F\u7528\u3002": "The site template does not match this reference experiment and cannot be enabled.",
  "\u6A21\u578B\u3001\u6E90\u7801\u6216\u8FD0\u884C\u73AF\u5883\u4E0E\u5192\u70DF\u65F6\u4E0D\u4E00\u81F4\uFF0C\u8BF7\u91CD\u65B0\u68C0\u6D4B\u3002": "The model, source code, or runtime environment changed since the smoke test. Run the checks again.",
  "S0 \u672A\u767B\u8BB0\u6216\u8BC1\u636E\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u521D\u59CB\u5316\u3002": "S0 is not registered or its evidence changed. Initialize again.",
  "\u65E0\u6548\u7684\u8FD0\u884C\u5668\u7248\u672C\u3002": "Invalid runner version.",
  "\u8BF7\u4F7F\u7528\u5DF2\u6821\u9A8C\u7684\u5DE5\u4F5C\u533A\u9A71\u52A8\u3002": "Use the verified workspace driver.",
  "\u521D\u59CB\u5316\u7F16\u53F7\u65E0\u6548\u3002": "Invalid initialization ID.",
  "\u5DE5\u4F5C\u533A\u521D\u59CB\u5316\u8BB0\u5F55\u65E0\u6548\u3002": "Invalid workspace initialization record.",
  "\u5DF2\u6709 S0 \u6B63\u5728\u8FD0\u884C\uFF0C\u8BF7\u5237\u65B0\u67E5\u770B\u8FDB\u5EA6\u3002": "S0 is already running. Refresh to see progress.",
  "\u670D\u52A1\u5668\u914D\u7F6E\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u65B0\u68C0\u6D4B\u5E76\u6267\u884C\u9996\u6B21 S0\u3002": "The server configuration changed. Repeat the checks and the initial S0 run.",
  "\u672A\u77E5\u7684 L3 \u521D\u59CB\u5316\u64CD\u4F5C\u3002": "Unknown L3 initialization operation.",
  "\u65E0\u6CD5\u8BFB\u53D6 L3 \u5DE5\u4F5C\u533A\u6216\u8BC1\u636E\uFF0C\u8BF7\u6838\u5BF9\u6743\u9650\u3001\u90E8\u7F72\u7248\u672C\u4E0E\u521D\u59CB\u5316\u8FDB\u5EA6\u3002": "Cannot read the L3 workspace or evidence. Check permissions, the deployed version, and initialization progress.",
  "{0} \u4E3A\u7A7A\u6216\u8D85\u8FC7 {1} KiB\u3002": "{0} is empty or exceeds {1} KiB.",
  "\u6587\u4EF6\u5728\u68C0\u6D4B\u671F\u95F4\u53D1\u751F\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u68C0\u67E5\u3002": "The file changed during inspection. Check it again.",
  "\u8BF7\u4F7F\u7528\u5DE5\u4F5C\u533A\u5916\u3001\u4E0E\u5176\u4ED6\u8F93\u5165\u5206\u5F00\u4E14\u4E0D\u542B\u7B26\u53F7\u94FE\u63A5\u6216 {root} \u7684\u771F\u5B9E\u8DEF\u5F84\u3002": "Use a real path outside the workspace, separate from other inputs, with no symlinks or {root}.",
  "\u8BF7\u4F7F\u7528\u6CA1\u6709\u81EA\u5B9A\u4E49 Git \u8FC7\u6EE4\u5668\u3001\u94A9\u5B50\u6216\u5DE5\u4F5C\u6811\u91CD\u5B9A\u5411\u7684\u5B98\u65B9\u72EC\u7ACB\u68C0\u51FA\u3002": "Use a standalone official checkout without custom Git filters, hooks, or working tree redirects.",
  "\u5F15\u64CE\u7248\u672C\u9501\u4E0D\u7B26\uFF0C\u8BF7\u91CD\u65B0\u521D\u59CB\u5316\u5DE5\u4F5C\u533A\u3002": "The engine version does not match the lock. Initialize the workspace again.",
  "\u5B89\u88C5\u7248\u4E0D\u80FD\u4F5C\u4E3A L3 \u539F\u7248\u3002\u8BF7\u68C0\u51FA\u5B98\u65B9 SGLang v0.5.22\uFF0C\u586B\u5199\u6E90\u7801\u8DEF\u5F84\u5E76\u91CD\u65B0\u68C0\u6D4B\u3001\u786E\u8BA4\u6307\u7EB9\u3002": "An installed package cannot serve as the L3 baseline. Check out official SGLang v0.5.22, enter the source path, repeat the checks, and confirm the fingerprint.",
  "\u8BF7\u68C0\u67E5\u7CFB\u7EDF Git\uFF0C\u5E76\u4F7F\u7528\u5E72\u51C0\u7684\u5B98\u65B9 SGLang v0.5.22\uFF08baa9befa3815\uFF09\u68C0\u51FA\uFF0C\u4E0D\u80FD\u4F7F\u7528\u4FEE\u6539\u7248\u6216\u5DF2\u5B89\u88C5\u5305\u3002": "Check the system Git installation and use a clean official SGLang v0.5.22 checkout (baa9befa3815), not a modified version or installed package.",
  "\u6E90\u7801\u6307\u7EB9\u6216\u5BFC\u5165\u8DEF\u5F84\u4E0D\u7B26\u3002\u8BF7\u4F7F\u7528\u72EC\u7ACB\u5B98\u65B9\u68C0\u51FA\uFF0C\u79FB\u9664\u5916\u90E8\u5171\u4EAB\u94FE\u63A5\u540E\u91CD\u65B0\u68C0\u6D4B\u3001\u786E\u8BA4\u3002": "The source fingerprint or import path does not match. Use a standalone official checkout, remove links to external shared code, then check and confirm again.",
  "\u8BF7\u4F7F\u7528\u65E0\u6682\u5B58\u3001\u672A\u8DDF\u8E2A\u6587\u4EF6\u3001\u672A\u5B8C\u6210\u5408\u5E76\u6216\u5DE5\u4F5C\u6811\u6539\u52A8\u7684\u5B98\u65B9 v0.5.22 \u68C0\u51FA\u3002": "Use an official v0.5.22 checkout with no staged changes, untracked files, unfinished merges, or working tree changes.",
  "\u8BF7\u5728\u670D\u52A1\u5668\u73AF\u5883\u4E2D\u6307\u5B9A\u5DF2\u6709 SGLang \u865A\u62DF\u73AF\u5883\u7684 bin/python \u5E76\u91CD\u65B0\u68C0\u6D4B\u3002": "In Server setup, specify bin/python in an existing SGLang virtual environment and run the checks again.",
  "\u8BF7\u9009\u62E9\u53EF\u6267\u884C\u7684 Linux \u865A\u62DF\u73AF\u5883 bin/python\u3002": "Select an executable bin/python in a Linux virtual environment.",
  "\u8BF7\u9009\u62E9 Linux Python \u4E8C\u8FDB\u5236\u7A0B\u5E8F\uFF0C\u4E0D\u652F\u6301\u542F\u52A8\u811A\u672C\u3002": "Select a Linux Python binary. Launcher scripts are not supported.",
  "\u8BF7\u68C0\u67E5\u865A\u62DF\u73AF\u5883 pyvenv.cfg \u4E2D\u7684 Python \u7248\u672C\u3002": "Check the Python version in the virtual environment\u2019s pyvenv.cfg.",
  "\u8BF7\u5728\u9009\u5B9A\u865A\u62DF\u73AF\u5883\u5B89\u88C5\u5B8C\u6574\u7684\u5305\uFF08\u542B\u7248\u672C\u5143\u6570\u636E\uFF09\uFF1A{0}": "Install the complete packages, including version metadata, in the selected virtual environment: {0}",
  "\u8BF7\u4E3A\u6240\u9009\u865A\u62DF\u73AF\u5883\u5B89\u88C5\u4E0E NVIDIA \u9A71\u52A8\u517C\u5BB9\u7684 CUDA \u7248 PyTorch\u3002": "Install a CUDA build of PyTorch compatible with the NVIDIA driver in the selected virtual environment.",
  "\u8BF7\u5B89\u88C5 NVIDIA Nsight Systems\uFF0C\u5E76\u586B\u5199 nsys \u53EF\u6267\u884C\u6587\u4EF6\u7684\u7EDD\u5BF9\u8DEF\u5F84\u3002": "Install NVIDIA Nsight Systems and enter the absolute path to the nsys executable.",
  "\u8BF7\u586B\u5199\u53EF\u6267\u884C\u7684 NVIDIA Nsight Systems nsys \u7EDD\u5BF9\u8DEF\u5F84\u3002": "Enter the absolute path to the NVIDIA Nsight Systems nsys executable.",
  "\u68C0\u67E5\u671F\u95F4\u8DEF\u5F84\u53D1\u751F\u53D8\u5316": "The path changed during inspection",
  "\u7248\u672C\u8F93\u51FA\u8FC7\u957F": "The version output is too long",
  "\u67E5\u8BE2\u7248\u672C\u8D85\u65F6": "The version check timed out",
  "\u67E5\u8BE2\u7248\u672C\u5931\u8D25": "The version check failed",
  "\u672A\u8FD4\u56DE\u6709\u6548\u7248\u672C\u53F7": "No valid version number was returned",
  "ninja \u4E0D\u53EF\u6267\u884C\uFF0C\u8BF7\u4FEE\u590D\u6267\u884C\u6743\u9650\u6216\u91CD\u65B0\u5B89\u88C5\uFF1A{0}": "ninja is not executable. Fix execute permissions or reinstall it: {0}",
  "\u672A\u627E\u5230 ninja\uFF0C\u8BF7\u5728\u63A8\u7406\u865A\u62DF\u73AF\u5883\u5B89\u88C5 ninja\uFF1A{0}": "ninja not found. Install it in the inference virtual environment: {0}",
  "\u4E0D\u662F\u53EF\u8BFB\u3001\u53EF\u6267\u884C\u7684\u666E\u901A\u6587\u4EF6": "Not a readable, executable regular file",
  "\u68C0\u67E5\u671F\u95F4\u6587\u4EF6\u53D1\u751F\u53D8\u5316": "The file changed during inspection",
  "\u65E0\u6CD5\u6267\u884C ninja --version": "Cannot run ninja --version",
  "{0}\uFF0C\u8BF7\u68C0\u67E5\u8DEF\u5F84\u548C\u6743\u9650\u6216\u5728\u63A8\u7406\u865A\u62DF\u73AF\u5883\u91CD\u65B0\u5B89\u88C5 ninja\uFF1A{1}": "{t0}. Check the path and permissions or reinstall ninja in the inference virtual environment: {1}",
  "\u6A21\u578B\u76EE\u5F55\u4E0D\u80FD\u5305\u542B\u94FE\u63A5\u6216\u7279\u6B8A\u6587\u4EF6\uFF0C\u8BF7\u4F7F\u7528\u771F\u5B9E\u7684\u672C\u5730\u6A21\u578B\u526F\u672C\u3002": "Use a local model copy without links or special files in the model directory.",
  "\u6A21\u578B\u6587\u4EF6\u4E0D\u53EF\u8BFB\uFF0C\u8BF7\u68C0\u67E5\u6A21\u578B\u76EE\u5F55\u6743\u9650\u3002": "Model files are unreadable. Check model directory permissions.",
  "\u8BF7\u8865\u9F50\u672C\u5730 tokenizer.json \u6216 tokenizer.model\u3002": "Provide a local tokenizer.json or tokenizer.model.",
  "\u751F\u6210 GSM8K \u8F93\u5165\u5FC5\u987B\u63D0\u4F9B\u6A21\u578B\u751F\u4EA7\u6A21\u677F chat_template.jinja\u3002": "Generating GSM8K inputs requires the model\u2019s production template, chat_template.jinja.",
  "\u8BF7\u68C0\u67E5\u6A21\u578B\u6743\u91CD\u5206\u7247\u7D22\u5F15\u3002": "Check the model weight shard index.",
  "\u8BF7\u9009\u62E9\u4E0D\u91CD\u590D\u7684\u7269\u7406 GPU \u7F16\u53F7\u3002": "Select distinct physical GPU IDs.",
  "\u8BF7\u9009\u62E9 1024 \u81F3 65535 \u7684\u7A7A\u95F2\u670D\u52A1\u7AEF\u53E3\u3002": "Choose an available service port from 1024 to 65535.",
  "\u4EFB\u52A1\u76EE\u5F55\u4E2D\u7684 GPU \u9884\u7559\u8BB0\u5F55\u65E0\u6548\uFF0C\u8BF7\u68C0\u67E5\u5DF2\u6709\u4EFB\u52A1\u3002": "Invalid GPU reservation in the task directory. Check existing tasks.",
  "\u6240\u9009 GPU \u6216\u7AEF\u53E3\u5DF2\u88AB\u5F85\u542F\u52A8\u7684 S0 \u9884\u7559\uFF0C\u8BF7\u7B49\u5F85\u6216\u91CD\u65B0\u9009\u62E9\u3002": "A pending S0 run reserved the selected GPU or port. Wait or select another.",
  "{0} \u5DF2\u88AB\u5B9E\u9A8C\u9501\u5B9A\uFF0C\u8BF7\u7B49\u5F85\u6216\u91CD\u65B0\u9009\u62E9\u3002": "An experiment has locked {0}. Wait or select another resource.",
  "\u65E0\u6CD5\u7ED1\u5B9A 127.0.0.1:{0}\uFF0C\u8BF7\u9009\u62E9\u5176\u4ED6\u7A7A\u95F2\u7AEF\u53E3\u3002": "Cannot bind to 127.0.0.1:{0}. Choose another available port.",
  "\u6240\u9009 GPU \u4E0D\u53EF\u89C1\uFF0C\u8BF7\u6838\u5BF9\u7269\u7406\u7F16\u53F7\u3001\u5BB9\u5668\u5206\u914D\u548C CUDA_VISIBLE_DEVICES\u3002": "The selected GPU is not visible. Check its physical ID, container allocation, and CUDA_VISIBLE_DEVICES.",
  "\u65E0\u6CD5\u786E\u5B9A\u9A71\u52A8\u7248\u672C\u6216 GPU \u552F\u4E00\u6807\u8BC6\uFF0C\u8BF7\u68C0\u67E5 nvidia-smi\u3002": "Cannot determine the driver version or GPU UUID. Check nvidia-smi.",
  "\u65E0\u6CD5\u8BC6\u522B GPU \u8BA1\u7B97\u8FDB\u7A0B\uFF0C\u8BF7\u68C0\u67E5 nvidia-smi \u8F93\u51FA\u3002": "Cannot identify GPU compute processes. Check the nvidia-smi output.",
  "L3 \u4EC5\u652F\u6301\u5185\u7F6E GSM8K-1319 \u6570\u636E\u96C6\u3002": "L3 supports only the built-in GSM8K-1319 dataset.",
  "GSM8K \u7B2C {0} \u9898\u7F3A\u5C11 question \u6216\u5B8C\u6574 answer\uFF08\u542B #### \u6570\u503C\uFF09\u3002": "GSM8K item {0} needs a question and a complete answer, including #### followed by a number.",
  "\u5B9E\u9A8C\u4E3B\u673A": "Experiment host",
  "\u9700\u8981 Linux \u548C Python 3.12 \u5DE5\u4F5C\u533A\u3002": "The workspace requires Linux and Python 3.12.",
  "\u5B98\u65B9 SGLang": "Official SGLang",
  "\u8BF7\u68C0\u67E5\u5B98\u65B9 Git \u68C0\u51FA\u3001\u5DE5\u4F5C\u6811\u53CA\u8BFB\u53D6\u6743\u9650\u3002": "Check the official Git checkout, working tree, and read permissions.",
  "{0}\uFF08\u53EA\u8BFB\u68C0\u67E5\uFF09": "{t0} (read-only check)",
  "\u8BF7\u68C0\u67E5 bin/python\u3001pyvenv.cfg \u53CA\u865A\u62DF\u73AF\u5883\u4E2D\u7684 CUDA \u7248 PyTorch\u3001NumPy\u3001Transformers\u3002": "Check bin/python, pyvenv.cfg, CUDA-enabled PyTorch, NumPy, and Transformers in the virtual environment.",
  "\u8BF7\u5728\u63A8\u7406\u865A\u62DF\u73AF\u5883\u5B89\u88C5 ninja\uFF0C\u5E76\u68C0\u67E5 bin/ninja \u7684\u6267\u884C\u6743\u9650\u3002": "Install ninja in the inference virtual environment and check execute permissions for bin/ninja.",
  "\u8BF7\u5B89\u88C5 Nsight Systems \u5E76\u6307\u5B9A\u53EF\u6267\u884C\u7684 nsys \u8DEF\u5F84\u3002": "Install Nsight Systems and specify the path to the nsys executable.",
  "\u6A21\u578B\u4E0E\u8D1F\u8F7D\u534F\u8BAE": "Model and workload protocol",
  "{0} \u4E2A\u6743\u91CD\u6587\u4EF6": "Weight files: {0}",
  "\u8BF7\u68C0\u67E5\u6A21\u578B\u914D\u7F6E\u3001safetensors \u6743\u91CD\u3001\u5206\u8BCD\u5668\u548C\u751F\u4EA7\u6A21\u677F chat_template.jinja\u3002": "Check the model configuration, safetensors weights, tokenizer, and production template chat_template.jinja.",
  "\u5185\u7F6E GSM8K-1319": "Built-in GSM8K-1319",
  "\u539F\u59CB\u9898\u5E93\u548C\u63D0\u793A\u8BCD\u534F\u8BAE\u5DF2\u6821\u9A8C\uFF0C1319 \u9053\u9898\u7684\u53C2\u8003\u7B54\u6848\u5747\u53EF\u8BC4\u5206\u3002": "Verified the original question set and prompt protocol. All 1,319 reference answers can be scored.",
  "\u65E0\u6CD5\u6821\u9A8C\u5185\u7F6E GSM8K-1319\uFF0C\u8BF7\u68C0\u67E5\u670D\u52A1\u5668\u4E0A\u7684\u6570\u636E\u96C6\u548C\u8FD0\u884C\u5668\u3002": "Cannot verify built-in GSM8K-1319. Check the dataset and runner on the server.",
  "GPU \u9884\u7559\u4E0E\u670D\u52A1\u7AEF\u53E3": "GPU reservations and service port",
  "GPU {0} \xB7 127.0.0.1:{1} \u53EF\u7528\uFF0C\u672A\u5360\u7528\u8D44\u6E90\u3002": "GPU {0} and 127.0.0.1:{1} are available. No resources were acquired.",
  "127.0.0.1:{0} \u53EF\u7528\uFF0C\u672A\u5360\u7528\u8D44\u6E90\u3002": "127.0.0.1:{0} is available. No resources were acquired.",
  "\u8BF7\u68C0\u67E5\u5361\u53F7\u3001\u7AEF\u53E3\u3001\u4EFB\u52A1\u76EE\u5F55\u548C GPU \u9501\u76EE\u5F55\u6743\u9650\u3002": "Check the GPU IDs, port, and permissions on the task and GPU lock directories.",
  "\u7269\u7406 GPU": "Physical GPUs",
  "\u8BF7\u68C0\u67E5 nvidia-smi\u3001\u8BBE\u5907\u5206\u914D\u3001\u663E\u5B58\u3001MIG \u548C\u8BA1\u7B97\u8FDB\u7A0B\u3002": "Check nvidia-smi, device allocation, GPU memory, MIG, and compute processes.",
  "\u9759\u6001\u663E\u5B58\u9884\u7B97": "Static GPU memory budget",
  "\u6240\u9009\u6BCF\u5F20\u5361\u6EE1\u8DB3\u6743\u91CD\u9884\u7B97\uFF1B\u7F13\u5B58\u4E0E\u5B9E\u9645\u52A0\u8F7D\u7531 S0 \u9A8C\u8BC1\u3002": "Each selected GPU has enough memory for the weights. S0 verifies caching and actual loading.",
  "\u8BF7\u91CA\u653E\u663E\u5B58\u6216\u589E\u52A0\u540C\u578B\u53F7 GPU\u3002": "Free up GPU memory or add more GPUs of the same model.",
  "\u5173\u95ED\u601D\u8003\u6A21\u5F0F": "Thinking mode off",
  "\u8BC4\u6D4B\u76EE\u5F55\u4E0D\u80FD\u6307\u5411\u5176\u4ED6\u4F4D\u7F6E\u3002": "The evaluation directory cannot redirect to another location.",
  "GSM8K \u8F93\u5165\u3001\u9898\u76EE\u3001\u6A21\u677F\u3001\u8BC4\u5206\u7A0B\u5E8F\u6216\u751F\u6210\u8BB0\u5F55\u4E0E\u786E\u8BA4\u7684\u534F\u8BAE\u4E0D\u4E00\u81F4\u3002": "The GSM8K inputs, questions, template, grader, or generation record do not match the confirmed protocol.",
  "GSM8K \u7F16\u7801\u6570\u91CF\u3001\u8BCD\u5143\u8303\u56F4\u6216\u4E0A\u4E0B\u6587\u957F\u5EA6\u4E0D\u7B26\u5408\u534F\u8BAE\u3002": "The GSM8K encoding count, token range, or context length does not meet the protocol.",
  "\u8BC4\u6D4B\u8F93\u5165\u8DEF\u5F84\u6216\u6A21\u578B\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u68C0\u67E5\u5E76\u786E\u8BA4\u3002": "The evaluation input path or model changed. Check and confirm again.",
  "\u6A21\u578B\u6216 GSM8K \u539F\u59CB\u6587\u4EF6\u5728\u751F\u6210\u671F\u95F4\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u68C0\u67E5\u3002": "The model or original GSM8K files changed during generation. Check again.",
  "S0 \u6821\u9A8C\u5931\u8D25\uFF1A{0}": "S0 verification failed: {t0}",
  "\u4F7F\u7528 PAA \u5185\u7F6E GSM8K \u534F\u8BAE\u53CA\u672C\u5730\u6D4B\u8BD5\u96C6\u3002": "Uses the built-in PAA GSM8K protocol and local test set.",
  "\u68C0\u9A8C\u6570\u5B66\u63A8\u7406\u7B54\u6848\u662F\u5426\u6B63\u786E\u3002": "Checks the accuracy of mathematical reasoning answers.",
  "\u6BCF\u8F6E\u5B8C\u6574\u8BC4\u6D4B 1319 \u9898\u3002": "Each full evaluation covers 1,319 questions.",
  "\u4E0D\u80FD\u4EE3\u8868\u901A\u7528\u8D28\u91CF\uFF1B\u5192\u70DF\u4EC5\u9A8C\u8BC1\u8BF7\u6C42\u6267\u884C\u4E0E\u8F93\u51FA\u957F\u5EA6\u3002": "Not a measure of overall quality. The smoke test checks only request execution and output length.",
  "\u51BB\u7ED3\u5206\u8BCD\u8F93\u5165\u3001\u4EFB\u52A1\u548C\u8BC4\u5206\u5668\uFF0C\u5206\u5C42\u5212\u5206\u5F00\u53D1\u96C6\u4E0E\u5C01\u5B58\u96C6\u3002": "Freeze tokenized inputs, tasks, and the grader. Use a stratified split for the development and holdout sets.",
  "\u542F\u52A8\u786E\u8BA4\u4E0E\u7AD9\u70B9\u4E0D\u4E00\u81F4": "Launch confirmation does not match the site",
  "\u8BF7\u4F7F\u7528\u672A\u4FEE\u6539\u7684 SGLang v0.5.22 \u5B98\u65B9\u6E90\u7801": "Use the unmodified official SGLang v0.5.22 source",
  "\u6D4B\u91CF\u811A\u672C\u6216\u51BB\u7ED3\u534F\u8BAE\u53D1\u751F\u53D8\u5316": "The measurement script or frozen protocol changed",
  "\u7AD9\u70B9\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u786E\u8BA4": "The site changed. Confirm again",
  "\u53C2\u8003\u76EE\u5F55\u6216\u7AD9\u70B9\u5FEB\u7167\u65E0\u6548": "Invalid reference directory or site snapshot",
  "SGLang \u6E90\u7801\u53D1\u751F\u53D8\u5316": "The SGLang source changed",
  "\u53C2\u8003\u6D4B\u91CF\u5DF2\u5B58\u5728\u6216\u7AD9\u70B9\u5DF2\u53D8\u5316": "Reference measurements already exist or the site changed",
  "\u6240\u9009 GPU \u5DF2\u88AB\u5360\u7528\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9\u7A7A\u95F2 GPU\u3002": "The selected GPU is busy. Select an idle GPU.",
  "\u542F\u52A8\u7AEF\u53E3\u5DF2\u4E0D\u53EF\u7528\uFF0C\u8BF7\u66F4\u6362\u7AEF\u53E3\u3002": "The launch port is no longer available. Choose another port.",
  "\u5192\u70DF\u8BF7\u6C42\u6570\u3001\u9519\u8BEF\u6216\u957F\u5EA6\u5F02\u5E38": "Unexpected request count, errors, or output lengths in the smoke test",
  "\u5192\u70DF\u5FC5\u987B\u5305\u542B\u524D 40 \u6761\u548C\u51B7\u542F\u52A8\u6700\u957F\u8BF7\u6C42": "The smoke test must include the first 40 requests and the longest cold-start request",
  "\u8BF7\u6C42\u9519\u8BEF\u3001\u987A\u5E8F\u5F02\u5E38\u6216\u8F93\u51FA\u957F\u5EA6\u4E0D\u7B26": "Request error, unexpected order, or output length mismatch",
  "\u7AD9\u70B9\u5FEB\u7167\u4E0D\u5339\u914D": "Site snapshot mismatch",
  "GSM8K \u9009\u62E9\u4E0E\u51BB\u7ED3\u914D\u7F6E\u4E0D\u4E00\u81F4": "The GSM8K selection does not match the frozen configuration",
  "\u5F00\u53D1\u8D1F\u8F7D\u91CD\u590D": "The development workload duplicates the full workload",
  "GSM8K \u51BB\u7ED3\u6587\u4EF6\u6216\u5206\u7EC4\u4E0D\u4E00\u81F4": "Frozen GSM8K files or splits do not match",
  "\u5B9E\u9645\u542F\u52A8\u4E0E\u786E\u8BA4\u7684\u53C2\u6570\u6216\u6E90\u7801\u4E0D\u4E00\u81F4": "The launch did not use the confirmed arguments or source code",
  "\u5192\u70DF\u539F\u59CB\u8BB0\u5F55\u4E0E\u6458\u8981\u4E0D\u4E00\u81F4": "The raw smoke test record does not match the summary",
  "S0 \u767B\u8BB0\u8BC1\u636E\u4E0D\u4E00\u81F4": "Registered S0 evidence does not match",
  "\u53C2\u8003\u7AD9\u70B9\u5DF2\u767B\u8BB0": "The reference site is already registered",
  "S0 \u8BC1\u636E\u7F3A\u5931\u6216\u683C\u5F0F\u9519\u8BEF\uFF0C\u8BF7\u91CD\u65B0\u751F\u6210\u53C2\u8003\u7AD9\u70B9\u3002": "S0 evidence is missing or malformed. Regenerate the reference site.",
  "\u8BC1\u636E\u4E0E\u672C\u6B21\u786E\u8BA4\u4E0D\u7B26\uFF0C\u8BF7\u91CD\u65B0\u590D\u6838": "Evidence does not match this confirmation. Review it again",
  "\u767B\u8BB0\u671F\u95F4\u8BC1\u636E\u53D1\u751F\u53D8\u5316": "Evidence changed during registration",
  "\u8C03\u4F18\u76EE\u5F55\u5FC5\u987B\u662F\u5F53\u524D\u7528\u6237\u7684\u79C1\u6709\u76EE\u5F55\uFF0C\u4E14\u4E0D\u80FD\u5305\u542B\u7B26\u53F7\u94FE\u63A5\u3002": "The tuning directory must be private to the current user and contain no symlinks.",
  "\u9700\u8981\u53EF\u8BFB\u53D6\u7684\u666E\u901A\u6587\u4EF6\u3002": "A readable regular file is required.",
  "\u914D\u7F6E\u6216\u7ED3\u679C\u6587\u4EF6\u8FC7\u5927\u3002": "The configuration or results file is too large.",
  "\u914D\u7F6E\u6216\u7ED3\u679C\u6587\u4EF6\u683C\u5F0F\u9519\u8BEF\u3002": "The configuration or results file is malformed.",
  "\u8BF7\u9009\u62E9\u5DE5\u4F5C\u533A\u5916\u3001\u4E0D\u542B\u7B26\u53F7\u94FE\u63A5\u7684\u672C\u5730\u6A21\u578B\u3002": "Select a local model outside the workspace with no symlinks.",
  "\u6A21\u578B\u76EE\u5F55\u4E0D\u80FD\u5305\u542B\u7B26\u53F7\u94FE\u63A5\u3002": "The model directory cannot contain symlinks.",
  "\u6A21\u578B\u6743\u91CD\u6587\u4EF6\u4E3A\u7A7A\u6216\u4E0D\u53EF\u8BFB\u3002": "The model weight file is empty or unreadable.",
  "\u9700\u8981\u5305\u542B model_type \u7684 config.json \u548C\u672C\u5730 safetensors \u6743\u91CD\u3002": "A config.json containing model_type and local safetensors weights are required.",
  "\u65E0\u6CD5\u8BFB\u53D6\u6A21\u578B\u914D\u7F6E\u6216\u6743\u91CD\u3002": "Cannot read the model configuration or weights.",
  "\u8BF7\u9009\u62E9\u5DE5\u4F5C\u533A\u548C\u6A21\u578B\u76EE\u5F55\u5916\u7684 SGLang Python\u3002": "Select a Python interpreter for SGLang outside the workspace and model directory.",
  "\u9700\u8981 Linux Python \u53EF\u6267\u884C\u6587\u4EF6\u3002": "A Linux Python executable is required.",
  "SGLang \u6E90\u7801\u4E0D\u80FD\u4E0E\u6A21\u578B\u3001\u5DE5\u4F5C\u533A\u6216\u6258\u7BA1\u76EE\u5F55\u91CD\u53E0\u3002": "The SGLang source must not overlap the model, workspace, or managed directory.",
  "SGLang \u6E90\u7801\u5171\u4EAB\u8DEF\u5F84\u6388\u6743\u65E0\u6548\uFF0C\u8BF7\u91CD\u65B0\u68C0\u6D4B\u5E76\u786E\u8BA4\u3002": "Invalid authorization for shared SGLang source paths. Repeat the checks and confirm.",
  "SGLang \u6E90\u7801\u65E0\u6548\u6216\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u68C0\u6D4B\u5E76\u786E\u8BA4\u3002": "The SGLang source is invalid or has changed. Repeat the checks and confirm.",
  "SGLang \u6E90\u7801\u7F3A\u5C11\u5355\u6279\u57FA\u51C6\u6A21\u5757\uFF0C\u8BF7\u91CD\u65B0\u68C0\u6D4B\u3002": "The SGLang source lacks the single-batch benchmark module. Repeat the checks.",
  "\u65E0\u6CD5\u901A\u8FC7 nvidia-smi \u786E\u8BA4 GPU \u7A7A\u95F2\u3002": "Cannot verify that the GPU is idle using nvidia-smi.",
  "\u65E0\u6CD5\u786E\u8BA4\u7269\u7406 GPU \u8EAB\u4EFD\u3001\u8D1F\u8F7D\u6216 MIG \u72B6\u6001\u3002": "Cannot verify the physical GPU identity, load, or MIG status.",
  "\u8FDC\u7AEF\u53EF\u89C1\u8BBE\u5907\u8303\u56F4\u65E0\u6548\u3002": "Invalid remote device visibility settings.",
  "\u6307\u5B9A GPU \u4E0D\u5728\u8FDC\u7AEF\u53EF\u89C1\u8BBE\u5907\u8303\u56F4\u5185\u3002": "The specified GPU is not visible on the remote host.",
  "GPU \u975E\u7A7A\u95F2\uFF0C\u5DF2\u505C\u6B62\u8C03\u4F18\u3002\u8BF7\u68C0\u67E5\u663E\u5B58\u3001\u5229\u7528\u7387\u548C\u8BA1\u7B97\u8FDB\u7A0B\u3002": "Tuning stopped because the GPU is busy. Check GPU memory, utilization, and compute processes.",
  "\u8C03\u4F18\u8BB0\u5F55\u65E0\u6548\u3002": "Invalid tuning record.",
  "\u6267\u884C\u5668\u610F\u5916\u9000\u51FA\uFF0C\u672A\u5B8C\u6210\u8C03\u4F18\u3002": "The executor quit unexpectedly before tuning finished.",
  "\u6570\u636E\u96C6\u540D\u79F0\u65E0\u6548\u3002": "Invalid dataset name.",
  "SGLang \u672A\u8FD4\u56DE\u5B8C\u6574\u3001\u53EF\u6BD4\u7684\u57FA\u51C6\u6570\u636E\uFF0C\u8BF7\u68C0\u67E5\u7248\u672C\u548C\u53EF\u7528\u663E\u5B58\u3002": "SGLang did not return complete, comparable benchmark data. Check the version and available GPU memory.",
  "SGLang \u672A\u8FD4\u56DE\u5B8C\u6574\u7684\u6570\u636E\u96C6\u56DE\u653E\u6307\u6807\u3002": "SGLang did not return complete dataset replay metrics.",
  "\u5206\u8BCD\u7ED3\u679C\u4E0E\u9ED8\u8BA4\u57FA\u51C6\u4E0D\u4E00\u81F4\uFF0C\u65E0\u6CD5\u6BD4\u8F83\u3002": "Cannot compare results because tokenization differs from the default benchmark.",
  "\u65E0\u6CD5\u786E\u8BA4\u6A21\u578B\u4E0A\u4E0B\u6587\u957F\u5EA6\uFF0C\u6216\u6837\u672C\u52A0\u8F93\u51FA\u8D85\u8FC7\u4E0A\u4E0B\u6587\u9650\u5236\u3002\u672A\u622A\u65AD\u8F93\u5165\u3002": "The model context length is unknown or the sample and output exceed it. The input was not truncated.",
  "\u672C\u5730\u5206\u8BCD\u5668\u6216\u5BF9\u8BDD\u6A21\u677F\u65E0\u6CD5\u5904\u7406\u6240\u9009\u6837\u672C\u3002": "The local tokenizer or chat template cannot process the selected samples.",
  "\u56DE\u653E\u8BF7\u6C42\u672A\u5B8C\u6574\u6267\u884C\u3001\u547D\u4E2D\u524D\u7F00\u7F13\u5B58\u6216\u8FD4\u56DE\u7684\u4EE4\u724C\u6570\u4E0D\u7B26\u3002": "Replay requests were incomplete, hit the prefix cache, or returned an unexpected token count.",
  "\u663E\u5B58\u4E0D\u8DB3\uFF0C\u8BF7\u9009\u62E9\u8F83\u5C0F\u6A21\u578B\u6216\u66F4\u5927\u663E\u5B58\u7684\u7A7A\u95F2 GPU\u3002": "Insufficient GPU memory. Select a smaller model or an idle GPU with more memory.",
  "\u627E\u4E0D\u5230 SGLang \u5355\u6279\u57FA\u51C6\u6A21\u5757\u6216\u4F9D\u8D56\uFF0C\u8BF7\u68C0\u67E5 Python \u73AF\u5883\u548C\u7248\u672C\u3002": "The SGLang single-batch benchmark module or its dependencies are missing. Check the Python environment and version.",
  "\u5F53\u524D SGLang \u7248\u672C\u4E0D\u652F\u6301\u8BE5\u7EC4\u53C2\u6570\u3002": "This SGLang version does not support these arguments.",
  "\u6A21\u578B\u9700\u8981\u81EA\u5B9A\u4E49\u4EE3\u7801\uFF0C\u51FA\u4E8E\u5B89\u5168\u8003\u8651\u4E0D\u6267\u884C\u3002": "The model requires custom code, which will not run for security reasons.",
  "SGLang \u79BB\u7EBF\u57FA\u51C6\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u6A21\u578B\u3001CUDA \u4F9D\u8D56\u548C\u540E\u7AEF\u517C\u5BB9\u6027\u3002": "The SGLang offline benchmark failed. Check the model, CUDA dependencies, and backend compatibility.",
  "\u672A\u6279\u51C6\u7684\u8C03\u4F18\u53C2\u6570\u3002": "Unapproved tuning parameters.",
  "\u5DF2\u53D6\u6D88\u8C03\u4F18\u3002": "Tuning canceled.",
  "\u5355\u7EC4\u57FA\u51C6\u8D85\u8FC7 15 \u5206\u949F\uFF0C\u5DF2\u7EC8\u6B62\u3002": "The benchmark was stopped after exceeding 15 minutes for one configuration.",
  "SGLang \u672A\u751F\u6210\u57FA\u51C6\u7ED3\u679C\uFF0C\u8BF7\u68C0\u67E5\u7248\u672C\u3002": "SGLang did not produce benchmark results. Check the version.",
  "\u57FA\u51C6\u5931\u8D25\u6216\u65E0\u53EF\u6BD4\u5019\u9009\uFF0C\u672A\u751F\u6210\u5EFA\u8BAE\u3002": "No recommendation was generated because the benchmark failed or no candidates were comparable.",
  "\u90E8\u5206\u5019\u9009\u5931\u8D25\uFF0C\u4EC5\u6BD4\u8F83\u6709\u6548\u7ED3\u679C\u3002": "Some candidates failed. Only valid results were compared.",
  "GPU \u7269\u7406\u6807\u8BC6\u53D1\u751F\u53D8\u5316\uFF0C\u5DF2\u505C\u6B62\u3002": "Stopped because the physical GPU ID changed.",
  "\u65E0\u6CD5\u542F\u52A8 SGLang \u6216\u8BFB\u5199\u8C03\u4F18\u7ED3\u679C\u3002": "Cannot start SGLang or read or write tuning results.",
  "\u81EA\u52A8\u8C03\u4F18\u4EC5\u652F\u6301 Linux\u3002": "Auto tuning is available only on Linux.",
  "\u8BF7\u9009\u62E9\u5355\u4E2A\u7269\u7406 GPU \u7F16\u53F7\u548C L1 \u6216 L2\u3002": "Select one physical GPU ID and either L1 or L2.",
  "\u6267\u884C\u5668\u7248\u672C\u65E0\u6548\u3002": "Invalid executor version.",
  "\u8BF7\u91CD\u65B0\u5B89\u88C5\u5E76\u6821\u9A8C\u8C03\u4F18\u6267\u884C\u5668\u3002": "Reinstall and verify the tuning executor.",
  "\u6267\u884C\u5668\u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u91CD\u65B0\u5B89\u88C5\u3002": "Executor verification failed. Reinstall it.",
  "GPU \u5DF2\u88AB\u5176\u4ED6\u8C03\u4F18\u4EFB\u52A1\u9501\u5B9A\uFF0C\u65E0\u6CD5\u72EC\u5360\u3002": "Another tuning task has locked the GPU. Exclusive access is unavailable.",
  "\u65E0\u6CD5\u542F\u52A8\u72EC\u7ACB\u6267\u884C\u5668\uFF0C\u8BF7\u91CD\u65B0\u521D\u59CB\u5316\u3002": "Cannot start the standalone executor. Initialize again.",
  "\u8C03\u4F18\u4EFB\u52A1\u7F16\u53F7\u65E0\u6548\u3002": "Invalid tuning task ID.",
  "\u4E0D\u652F\u6301\u7684\u8C03\u4F18\u64CD\u4F5C\u3002": "Unsupported tuning operation.",
  "\u5DF2\u8BF7\u6C42\u53D6\u6D88\uFF0C\u7B49\u5F85\u6267\u884C\u5668\u505C\u6B62\u3002": "Cancellation requested. Waiting for the executor to stop.",
  "\u8C03\u4F18\u4EFB\u52A1\u3001\u6587\u4EF6\u6216\u8DEF\u5F84\u65E0\u6548\uFF0C\u8BF7\u68C0\u67E5\u8FDC\u7AEF\u5DE5\u4F5C\u533A\u548C\u6743\u9650\u3002": "Invalid tuning task, file, or path. Check the remote workspace and permissions.",
  "\u8C03\u4F18\u4EFB\u52A1\u5206\u9875\u53C2\u6570\u65E0\u6548\u3002": "Invalid pagination parameters for tuning tasks."
};

// src/locales/research.js
var research_default = {
  // Experiment policy, approval and recovery
  "\u65B0\u5B9E\u9A8C\u4EC5\u652F\u6301\u81EA\u4E3B\u7814\u7A76\uFF0C\u8BF7\u914D\u7F6E\u53D7\u7BA1 SSH \u73AF\u5883\u5E76\u6279\u51C6\u53D1\u9001\u672C\u8F6E\u6E90\u7801\u3002": "New experiments require autonomous research. Set up managed SSH and approve sending the source code for this run.",
  "\u6309\u9700\u8865\u91C7\u9700\u8981\u672C\u6B21\u5B9E\u9A8C\u5355\u72EC\u6388\u6743\u3002": "On-demand capture requires separate approval for this experiment.",
  "\u81EA\u52A8\u5BA1\u6279\u53EA\u9002\u7528\u4E8E\u5DF2\u660E\u786E\u6388\u6743\u672C\u6B21 GPU \u5B9E\u6D4B\u7684\u81EA\u4E3B\u5F00\u53D1\u5B9E\u9A8C": "Auto-approval is only available for autonomous experiments with explicit permission to run GPU tests.",
  "\u8865\u4E01\u5BA1\u6279\u65B9\u5F0F\u4E0E\u6267\u884C\u6388\u6743\u4E0D\u7B26": "The patch approval mode does not match the execution permissions.",
  "\u5DF2\u6709\u5B9E\u9A8C\u7684\u6388\u6743\u6216\u9884\u7B97\u4E0D\u540C\uFF0C\u8BF7\u91CD\u65B0\u521B\u5EFA\u5B9E\u9A8C\u3002": "The existing experiment has different permissions or a different budget. Create a new experiment.",
  "\u670D\u52A1\u5668\u672A\u786E\u8BA4\u672C\u6B21\u81EA\u4E3B\u7814\u7A76\u7B56\u7565\u6216\u8865\u91C7\u6388\u6743\uFF0C\u8BF7\u91CD\u65B0\u521D\u59CB\u5316\u5DE5\u4F5C\u533A\u3002": "The server did not confirm the research policy or capture permissions. Reinitialize the workspace.",
  "\u5B9E\u9A8C\u7B56\u7565\u5DF2\u56FA\u5B9A\uFF0C\u4E0D\u53EF\u66FF\u6362": "The experiment policy is locked and cannot be changed.",
  "\u4EC5\u7814\u7A76\u672C\u8F6E\u539F\u7248\u70ED\u70B9\uFF0C\u4FDD\u7559\u516C\u5F00\u7ECF\u9A8C\u68C0\u7D22\u3002\u5DF2\u6388\u6743\u591A\u6B21\u6309\u9700\u8865\u91C7\u3002": "Research is limited to hotspots in the original version for this run. Public knowledge search is enabled. Multiple on-demand captures are authorized.",
  "\u4EC5\u7814\u7A76\u672C\u8F6E\u539F\u7248\u70ED\u70B9\uFF0C\u4FDD\u7559\u516C\u5F00\u7ECF\u9A8C\u68C0\u7D22\u3002\u5DF2\u6388\u6743\u4E00\u6B21\u6295\u5F71\u8865\u91C7\u3002": "Research is limited to hotspots in the original version for this run. Public knowledge search is enabled. One projection capture is authorized.",
  "\u4EC5\u7814\u7A76\u672C\u8F6E\u539F\u7248\u70ED\u70B9\uFF0C\u4FDD\u7559\u516C\u5F00\u7ECF\u9A8C\u68C0\u7D22\u3002\u4E0D\u989D\u5916\u8865\u91C7\u3002": "Research is limited to hotspots in the original version for this run. Public knowledge search is enabled. No additional data will be captured.",
  "\u672C\u5B9E\u9A8C\u5DF2\u6388\u6743\u81EA\u52A8\u5BA1\u6279\uFF0C\u4EC5\u5728\u9884\u7B97\u5185\u5B9E\u6D4B\u901A\u8FC7\u9759\u6001\u68C0\u67E5\u7684\u8865\u4E01\u3002": "Auto-approval is enabled for this experiment. Only patches that pass static checks will be tested, within budget.",
  "\u5F53\u524D\u6A21\u578B\u8D26\u6237\u6216\u5B9E\u9A8C\u7AD9\u70B9\u4E0E\u4EFB\u52A1\u4E0D\u7B26": "The current model account or experiment environment does not match the task.",
  "\u5B9E\u9A8C\u5DF2\u6682\u505C\uFF0C\u8BF7\u5148\u6062\u590D\u8FD0\u884C\u3002": "Resume the paused experiment first.",
  "\u672C\u8F6E\u81EA\u52A8\u63A8\u8FDB\u65F6\u95F4\u5DF2\u7528\u5C3D": "This run has reached its automation time limit.",
  "\u672C\u8F6E\u5DF2\u7ED3\u675F\uFF0C\u4E0D\u80FD\u7EE7\u7EED\u81EA\u52A8\u5F00\u53D1": "This run has ended. Autonomous development cannot continue.",
  "\u672A\u6536\u5230\u786E\u5B9A\u7684 GPU \u5B9E\u6D4B\u56DE\u6267\uFF0C\u7981\u6B62\u81EA\u52A8\u91CD\u8BD5\u3002": "The GPU test result is unconfirmed. Automatic retries are disabled.",
  "\u672C\u8F6E\u672A\u6388\u6743\u6309\u9700\u8865\u91C7\u6216\u8349\u7A3F\u72B6\u6001\u5DF2\u53D8\u5316\u3002": "On-demand capture was not authorized for this run, or the draft status changed.",
  "\u7B2C {0} \u7248\uFF1A\u6838\u5BF9\u6309\u9700\u8865\u91C7\u8BF7\u6C42\u3002{1}": "Version {0}: Checking the on-demand capture request. {1}",
  "\u6309\u9700\u8865\u91C7\u8BB0\u5F55\u5DF2\u53D8\u5316\uFF0C\u505C\u6B62\u5F00\u53D1\u3002": "Development stopped because the on-demand capture record changed.",
  "\u5B9E\u9A8C\u5DF2\u6682\u505C\u6216\u63D0\u4EA4\u72B6\u6001\u5DF2\u53D8\u5316\uFF0C\u672A\u63A5\u53D7\u672C\u6B21\u8349\u7A3F\u3002": "Draft not accepted. The experiment is paused or the submission status changed.",
  "\u6062\u590D\u7684\u8349\u7A3F\u4E0E\u8BE5\u8F6E\u8BB0\u5F55\u4E0D\u7B26\uFF0C\u505C\u6B62\u6267\u884C": "Execution stopped. The restored draft does not match the record for this attempt.",
  "\u8FBE\u5230\u65F6\u95F4\u4E0A\u9650\uFF0C\u5DF2\u505C\u6B62\u81EA\u52A8\u63A8\u8FDB\u3002": "Automation stopped at the time limit.",
  "\u7B2C {0} \u8F6E\u81EA\u52A8\u5BA1\u6279\u901A\u8FC7\uFF0C\u6B63\u5728 GPU \u4E0A\u4F7F\u7528\u771F\u5B9E\u5C42\u6743\u91CD\u9A8C\u8BC1\u8BE5\u8865\u4E01\u3002": "Attempt {0} was approved automatically. Testing the patch on the GPU with actual layer weights.",
  "\u7B2C {0} \u8F6E\u4EBA\u5DE5\u5BA1\u6279\u901A\u8FC7\uFF0C\u6B63\u5728 GPU \u4E0A\u4F7F\u7528\u771F\u5B9E\u5C42\u6743\u91CD\u9A8C\u8BC1\u8BE5\u8865\u4E01\u3002": "Attempt {0} was approved manually. Testing the patch on the GPU with actual layer weights.",
  "\u672A\u83B7\u5F97\u6709\u6548\u7684\u5019\u9009\u7F16\u53F7\u6216\u4EE3\u7801\u6307\u7EB9\uFF0C\u505C\u6B62\u6267\u884C": "Execution stopped. No valid candidate ID or code fingerprint was received.",
  "\u5F53\u524D\u8F6E\u6B21\u6216\u4EE3\u7801\u5DF2\u53D8\u5316\uFF0C\u672A\u6388\u6743\u6267\u884C": "Execution not authorized. The attempt or code changed.",
  "\u91CD\u65B0\u6838\u5BF9\u7684\u4EE3\u7801\u4E0E\u8D85\u65F6\u7248\u672C\u4E0D\u4E00\u81F4\uFF0C\u672A\u6388\u6743\u91CD\u6D4B\u3002": "Retest not authorized. The code no longer matches the version that timed out.",
  "\u7B2C {0} \u8F6E\u901A\u8FC7\u9759\u6001\u68C0\u67E5\uFF0C\u7B49\u5F85\u4EBA\u5DE5\u6838\u5BF9\u5E76\u6279\u51C6 GPU \u6267\u884C\u3002": "Attempt {0} passed static checks. Awaiting manual review and approval to run on the GPU.",
  "\u5019\u9009\u5DF2\u53D8\u66F4\u6216\u5DF2\u6709\u51B3\u5B9A\uFF0C\u8BF7\u5237\u65B0\u8FDB\u5EA6": "The candidate changed or a decision was already made. Refresh progress.",
  "\u5DF2\u62D2\u7EDD\u5F53\u524D\u7248\u672C\uFF0C\u672A\u6279\u51C6\u6267\u884C\u3002": "This version was rejected and will not run.",
  "\u5DF2\u6682\u505C\u8BA1\u65F6\uFF0C\u6062\u590D\u540E\u9700\u91CD\u65B0\u6838\u5BF9\u672A\u6D4B\u91CF\u7684\u8349\u7A3F\u3002": "Timer paused. Untested drafts must be checked again when you resume.",
  "\u81EA\u52A8\u63A8\u8FDB\u542F\u52A8\u5931\u8D25\uFF0C\u5DF2\u4FDD\u7559\u5B9E\u9A8C\u8BB0\u5F55\u3002": "Automation could not start. The experiment record was saved.",
  "\u5DF2\u6062\u590D\u8BA1\u65F6\uFF0C\u6CBF\u7528\u672C\u6B21\u5B9E\u9A8C\u7684\u5269\u4F59\u65F6\u9650\u3002": "Timer resumed with the time remaining for this experiment.",
  "\u539F\u5B9E\u9A8C\u7B56\u7565\u6216\u8865\u91C7\u6388\u6743\u4E0D\u4E00\u81F4\uFF0C\u8BF7\u4F7F\u7528\u539F\u914D\u7F6E\u6838\u5BF9\u4EFB\u52A1\u3002": "The experiment policy or capture permissions do not match. Check the task using its original settings.",
  "\u4E0A\u6B21\u8865\u91C7\u6CA1\u6709\u786E\u5B9A\u56DE\u6267\uFF0C\u7981\u6B62\u81EA\u52A8\u91CD\u653E\u3002": "The previous capture is unconfirmed. Automatic replay is disabled.",
  "\u4E0A\u6B21\u5B9E\u6D4B\u672A\u6536\u5230\u786E\u5B9A\u56DE\u6267\uFF0C\u4E0D\u80FD\u81EA\u52A8\u91CD\u8BD5\u3002": "The previous test result is unconfirmed. Automatic retries are disabled.",
  "\u5F53\u524D\u914D\u7F6E\u4E0B\u65E0\u53EF\u67E5\u770B\u7684\u8BE5\u8F6E\u4EE3\u7801\u3002": "Code for this attempt is unavailable with the current settings.",
  "\u8BF7\u6062\u590D\u521B\u5EFA\u5B9E\u9A8C\u65F6\u7684\u6A21\u578B\u8D26\u6237\u548C\u7AD9\u70B9\u914D\u7F6E\u3002": "Restore the model account and environment settings used to create this experiment.",
  "\u81EA\u52A8\u63A8\u8FDB\u65F6\u95F4\u5DF2\u7528\u5C3D\u3002": "Automation has reached its time limit.",
  "\u81EA\u52A8\u63A8\u8FDB\u65F6\u95F4\u5DF2\u7528\u5C3D": "Automation has reached its time limit.",
  "\u5B9E\u9A8C\u5DF2\u6682\u505C\uFF0C\u8BF7\u5728\u6062\u590D\u540E\u91CD\u65B0\u6838\u5BF9\u5019\u9009\u3002": "Experiment paused. Check the candidate again after resuming.",
  "\u6B63\u5728\u56DE\u653E\u539F\u7248\u51BB\u7ED3\u8D1F\u8F7D\u3002": "Replaying the frozen workload on the original version.",
  "\u6B63\u5728\u5206\u6790\u70ED\u70B9\u7EDF\u8BA1\u548C\u6838\u9A8C\u8865\u91C7\u8BC1\u636E\u3002": "Analyzing hotspot statistics and verifying the additional capture data.",
  "\u6B63\u5728\u4F7F\u7528\u539F\u7248\u6A21\u578B\u8865\u91C7\u9010\u5C42\u6570\u636E\u3002": "Capturing additional per-layer data from the original model.",
  "\u6B63\u5728\u6838\u9A8C\u56DE\u653E\u62A5\u544A\u5E76\u914D\u5BF9\u539F\u7248\u70ED\u70B9\u3002": "Verifying the replay report and matching hotspots to the original version.",
  "\u63A8\u8FDB\u5668\u5DF2\u9000\u51FA\uFF0C\u8BF7\u6062\u590D\u5B9E\u9A8C\u518D\u6838\u5BF9\u5019\u9009\u3002": "The automation process exited. Resume the experiment and check the candidate again.",
  "\u4E0A\u6B21\u6309\u9700\u8865\u91C7\u6CA1\u6709\u786E\u5B9A\u56DE\u6267\uFF0C\u5DF2\u4FDD\u7559\u73B0\u573A\uFF0C\u7981\u6B62\u81EA\u52A8\u91CD\u653E\u3002": "The previous on-demand capture is unconfirmed. State was preserved and automatic replay is disabled.",
  // AGH review and development progress
  "\u672A\u80FD\u8FDE\u63A5\u672C\u673A AGH \u590D\u6838\u670D\u52A1\uFF0C\u672A\u63D0\u4EA4\u590D\u6838\u3002": "Could not connect to the local AGH review service. No review was submitted.",
  "AI \u8FDE\u7EED 10 \u5206\u949F\u672A\u53D6\u5F97\u65B0\u7684\u6750\u6599\u6216\u8349\u7A3F\uFF0C\u5DF2\u6682\u505C\uFF0C\u672A\u589E\u52A0\u63D0\u4EA4\u6B21\u6570\u3002": "Paused after 10 minutes without new material or a draft from the AI. No submission was counted.",
  "AGH \u540E\u53F0\u6A21\u578B\u672A\u6B63\u5E38\u5B8C\u6210\uFF0C\u8BF7\u68C0\u67E5\u5E95\u5EA7\u6A21\u578B\u8D26\u6237\u53CA\u63D2\u4EF6\u4FE1\u4EFB\u3002": "The AGH background model did not finish. Check the base model account and plugin trust settings.",
  "\u672A\u77E5\u590D\u6838\u89D2\u8272": "Unknown reviewer role.",
  "\u65E0\u53EF\u9760\u5019\u9009\uFF1A{0}": "No reliable candidate: {0}",
  "\u5F00\u53D1\u6A21\u578B\u672A\u4EA4\u4ED8\u5B8C\u6574\u3001\u6709\u6548\u7684\u8349\u7A3F\uFF0C\u5DF2\u6682\u505C\uFF0C\u672A\u589E\u52A0\u63D0\u4EA4\u6B21\u6570\u3002": "Paused because the development model did not return a complete, valid draft. No submission was counted.",
  "\u5BA1\u6279\u5BF9\u5E94\u7684\u4EE3\u7801\u5DF2\u53D8\u5316": "The code submitted for approval changed.",
  "\u672A\u6279\u51C6\u5F53\u524D\u8865\u4E01": "The current patch was not approved.",
  "\u670D\u52A1\u5668\u4E0E\u672C\u673A\u8BB0\u5F55\u7684\u5019\u9009\u7B56\u7565\u4E0D\u7B26": "The server and local candidate policies do not match.",
  "\u81EA\u4E3B\u7814\u7A76\u4EFB\u52A1\u5F52\u5C5E\u6216\u8865\u91C7\u6388\u6743\u4E0D\u4E00\u81F4\u3002": "The autonomous research task owner or capture permissions do not match.",
  "\u672C\u6B21\u672A\u6388\u6743 SSH \u81EA\u4E3B\u5F00\u53D1\u3002": "Autonomous development over SSH was not authorized for this run.",
  "\u4E0A\u6B21\u8865\u91C7\u6CA1\u6709\u786E\u5B9A\u56DE\u6267\uFF0C\u4FDD\u7559\u73B0\u573A\uFF0C\u7981\u6B62\u81EA\u52A8\u91CD\u653E\u3002": "The previous capture is unconfirmed. State was preserved and automatic replay is disabled.",
  "\u4E0A\u6B21 GPU \u6D4B\u91CF\u672A\u6536\u5230\u786E\u5B9A\u56DE\u6267\uFF0C\u4FDD\u7559\u73B0\u573A\uFF0C\u4E0D\u81EA\u52A8\u91CD\u8BD5\u3002": "The previous GPU measurement is unconfirmed. State was preserved. There will be no automatic retry.",
  "\u8FBE\u5230\u5F00\u53D1\u8F6E\u6B21\u4E0A\u9650\uFF0C\u672A\u767B\u8BB0\u5019\u9009\u3002": "Development attempt limit reached. No candidate was registered.",
  "\u8FBE\u5230\u5F00\u53D1\u8F6E\u6B21\u4E0A\u9650\uFF0C\u672A\u767B\u8BB0\u5019\u9009\u3002{0}": "Development attempt limit reached. No candidate was registered. {t0}",
  "\u68C0\u67E5 S2 \u539F\u7248\u70ED\u70B9\u3001\u786C\u4EF6\u548C\u7B7E\u540D\uFF0C\u7B26\u5408\u6761\u4EF6\u65F6\u6267\u884C\u4E00\u6B21\u6295\u5F71\u8865\u91C7\u3002": "Checking S2 hotspots, hardware and signatures for the original version. One projection capture will run if eligible.",
  "\u672A\u6536\u5230\u6709\u6548\u8865\u91C7\u56DE\u6267\uFF0C\u4FDD\u7559\u73B0\u573A\u3002": "No valid capture confirmation was received. State was preserved.",
  "\u5DF2\u53D6\u5F97\u672C\u8F6E\u6295\u5F71\u6458\u8981\u3002": "Projection summary received for this run.",
  "\u4E0D\u9002\u7528\u6295\u5F71\u8865\u91C7\uFF0C\u7EE7\u7EED\u7814\u7A76\u539F\u7248\u70ED\u70B9\u3002": "Projection capture does not apply. Continuing to analyze the original hotspots.",
  "\u6B63\u5728\u68C0\u7D22\u516C\u5F00\u7ECF\u9A8C\uFF0C\u6838\u5BF9 S2 \u70ED\u70B9\u548C\u5DF2\u6388\u6743\u7684\u6E90\u7801\u3002": "Searching public knowledge and checking S2 hotspots against the authorized source code.",
  "\u5F53\u524D\u5F00\u53D1\u6750\u6599\u4E0E\u8865\u91C7\u8BB0\u5F55\u4E0D\u7B26\uFF0C\u505C\u6B62\u751F\u6210\u8349\u7A3F\u3002": "Draft generation stopped. The development material does not match the capture records.",
  "\u7AD9\u70B9\u6216\u51BB\u7ED3\u8BC1\u636E\u53D8\u5316\uFF0C\u4E0D\u80FD\u590D\u7528\u8349\u7A3F": "The environment or frozen evidence changed. The draft cannot be reused.",
  "\u6309\u9700\u8865\u91C7\u8D44\u6599\u4E0D\u5C5E\u4E8E\u672C\u6B21\u5B9E\u9A8C\u6388\u6743\u3002": "The on-demand capture data falls outside this experiment\u2019s permissions.",
  "\u7F16\u5199\u7B2C {0} \u7248\uFF1A\u5206\u6790\u70ED\u70B9\u5E76\u751F\u6210\u8865\u4E01\u3002": "Drafting version {0}: Analyzing hotspots and generating a patch.",
  "\u7F16\u5199\u7B2C {0} \u7248\uFF1A\u6839\u636E\u53CD\u9988\u4FEE\u590D\uFF1A{1}": "Drafting version {0}: Addressing feedback: {t1}",
  "\u8FDE\u7EED\u7533\u8BF7\u5DF2\u63D0\u4F9B\u7684\u8865\u91C7\u6570\u636E\uFF0C\u5DF2\u6682\u505C\uFF0C\u672A\u91CD\u590D\u5360\u5361\u3002": "Paused after repeated requests for data already captured. The GPU was not used again.",
  "\u7B2C {0} \u7248\u5DF2\u63D0\u4EA4\u68C0\u67E5\uFF0C\u6838\u5BF9\u5019\u9009\u7ED3\u6784\u3001\u51BB\u7ED3\u8BC1\u636E\u548C\u8865\u4E01\u6307\u7EB9\u3002": "Version {0} submitted. Checking candidate structure, frozen evidence and patch fingerprint.",
  "\u8D85\u65F6\u7248\u672C\u91CD\u65B0\u6821\u9A8C\u5931\u8D25\uFF0C\u672A\u6388\u6743\u6267\u884C\uFF1A{0}": "The version that timed out failed revalidation. Execution not authorized: {t0}",
  "\u8349\u7A3F\u6821\u9A8C\u5931\u8D25\uFF1A{0}": "Draft validation failed: {t0}",
  "\u5355\u6B21 GPU \u5F00\u53D1\u6D4B\u8BD5\u8D85\u8FC7 30 \u5206\u949F\uFF0C\u5DF2\u786E\u8BA4\u505C\u6B62\u5E76\u4FDD\u7559\u5019\u9009\u548C\u65E5\u5FD7\u3002\u7EE7\u7EED\u8FD0\u884C\u5C06\u91CD\u65B0\u6838\u5BF9\u5E76\u91CD\u6D4B\u540C\u4E00\u7248\u3002": "The GPU development test exceeded 30 minutes and was confirmed stopped. The candidate and logs were saved. Resume to recheck and retest the same version.",
  "\u672A\u6536\u5230\u6709\u6548\u7684 GPU \u5B9E\u6D4B\u56DE\u6267\uFF0C\u505C\u6B62\u6267\u884C\uFF0C\u4E0D\u81EA\u52A8\u91CD\u8BD5\u3002": "Execution stopped without valid GPU test confirmation. There will be no automatic retry.",
  "\u72EC\u7ACB\u5B9E\u6D4B\u672A\u901A\u8FC7\uFF1A{0}": "Independent test failed: {t0}",
  "\u72EC\u7ACB\u5B9E\u6D4B\u901A\u8FC7\uFF0C\u6B63\u5728\u6838\u5BF9\u5E76\u767B\u8BB0\u5019\u9009\u3002": "Independent test passed. Checking and registering the candidate.",
  "\u72EC\u7ACB\u5B9E\u6D4B\u901A\u8FC7\uFF0C\u6B63\u5728\u6838\u5BF9\u5E76\u767B\u8BB0\u5019\u9009\u3002{0}": "Independent test passed. Checking and registering the candidate. {t0}",
  "\u5019\u9009\u7F16\u53F7\u53D8\u5316\uFF0C\u505C\u6B62\u767B\u8BB0": "Registration stopped because the candidate ID changed.",
  "\u72EC\u7ACB\u5B9E\u6D4B\u901A\u8FC7\uFF0C\u63D0\u4EA4 S3 \u590D\u6838\uFF1B\u4E0D\u66FF\u4EE3\u6B63\u5F0F S4\u2013S7 \u9A8C\u6536\u3002": "Independent test passed. Submitting for S3 review. Formal S4\u2013S7 acceptance checks are still required.",
  "\u5DF2\u5B8C\u6210 S3 \u590D\u6838\uFF0C\u540E\u7EED\u7ED3\u679C\u4EE5\u6B63\u5F0F\u5FAE\u57FA\u51C6\u3001\u5BF9\u7167\u5B9E\u9A8C\u4E0E\u8D28\u91CF\u9A8C\u6536\u4E3A\u51C6\u3002": "S3 review complete. Final results depend on the formal microbenchmark, controlled experiment and quality checks.",
  "\u4E0A\u6B21\u5B9E\u6D4B\u6216\u53D1\u5E03\u672A\u6536\u5230\u786E\u5B9A\u56DE\u6267\uFF0C\u5DF2\u505C\u6B62\u81EA\u52A8\u5BA1\u6279\u3002": "Auto-approval stopped because the previous test or publication is unconfirmed.",
  "\u6B63\u5728\u590D\u6838\u9002\u914D\u8303\u56F4\u3001\u771F\u5B9E\u547D\u4E2D\u548C\u5019\u9009\u4EE3\u7801\u3002": "Reviewing compatibility, actual patch hits and candidate code.",
  "\u81EA\u52A8\u63A8\u8FDB\u5DF2\u7ED3\u675F\uFF0C\u4EE5 S7 \u5B9E\u9645\u9A8C\u6536\u7ED3\u8BBA\u4E3A\u51C6\u3002": "Automation finished. See S7 for the final acceptance verdict.",
  "\u7B49\u5F85\u4EBA\u5DE5\u5904\u7406\uFF0C\u8BF7\u6838\u5BF9\u5B9E\u9A8C\u9636\u6BB5\u548C\u8BC1\u636E\u3002": "Manual action required. Check the experiment stage and evidence.",
  "\u81EA\u52A8\u63A8\u8FDB\u5F02\u5E38\u505C\u6B62\uFF0C\u8BF7\u6838\u5BF9\u5B9E\u9A8C\u9636\u6BB5\u548C\u8BC1\u636E\u3002": "Automation stopped unexpectedly. Check the experiment stage and evidence.",
  "\u8FD0\u884C\u5668\u5F02\u5E38\uFF0C\u5DF2\u505C\u6B62\u63A8\u8FDB\uFF0C\u672A\u8986\u76D6\u5B9E\u9A8C\u8BB0\u5F55\u3002": "Automation stopped due to a runner error. The experiment record was not overwritten.",
  "\u6309\u9700\u8865\u91C7\u672A\u901A\u8FC7\u68C0\u67E5\uFF1A{0}": "On-demand capture check failed: {t0}",
  "\u6309\u9700\u8865\u91C7\u56DE\u6267\u4E0D\u4E00\u81F4\uFF0C\u5DF2\u505C\u6B62\uFF0C\u7981\u6B62\u81EA\u52A8\u91CD\u653E\u3002": "Stopped because the on-demand capture confirmation does not match. Automatic replay is disabled.",
  "\u5DF2\u6838\u9A8C\u65B0\u589E\u7684\u70ED\u70B9\u7EDF\u8BA1\u3002": "New hotspot statistics verified.",
  "\u5DF2\u590D\u7528\u76F8\u540C\u6A21\u5F0F\u7684\u5168\u90E8\u70ED\u70B9\u7EDF\u8BA1\u3002": "All hotspot statistics were reused from the same capture mode.",
  "\u8865\u91C7\u540E\u5B9E\u9A8C\u5DF2\u505C\u6B62\uFF0C\u672A\u7EE7\u7EED\u63D0\u4EA4\u8349\u7A3F\u3002": "The experiment stopped after capture. No further draft was submitted.",
  "\u8865\u91C7\u884C\u4E0E\u8BF7\u6C42\u4E0D\u4E00\u81F4": "Captured rows do not match the request.",
  "\u8865\u91C7\u7EDF\u8BA1\u65E0\u6548": "Invalid capture statistics.",
  "\u8865\u91C7\u8BB0\u5F55\u65E0\u6548": "Invalid capture record.",
  "S4 \u8BC1\u636E\u6587\u4EF6\u5F02\u5E38": "Invalid S4 evidence file.",
  "S4 \u56FE\u8986\u76D6\u51ED\u8BC1\u4E0D\u5B8C\u6574\u6216\u5DF2\u53D8\u5316\uFF0C\u5DF2\u4FDD\u7559\u539F\u4EF6\u3002": "S4 graph coverage evidence is incomplete or changed. The original was preserved.",
  "S4 \u7559\u6863\u8DEF\u5F84\u65E0\u6548": "Invalid S4 archive path.",
  "S4 \u6062\u590D\u524D\u6838\u5BF9\u5931\u8D25": "S4 pre-resume checks failed.",
  // SSH development and evidence integrity
  "\u4EC5\u63A5\u53D7 plan.json\u3001patch.py\u3001functions.py \u4E09\u4EFD\u975E\u7A7A UTF-8 \u8349\u7A3F\uFF0C\u6BCF\u4EFD\u6700\u591A 64 KiB\u3002": "Provide exactly three nonempty UTF-8 drafts: plan.json, patch.py and functions.py. Each must be at most 64 KiB.",
  "\u672C\u8F6E\u6CA1\u6709\u53EF\u7528\u7684\u8865\u91C7\u6388\u6743\u3002": "No additional capture is authorized for this run.",
  "\u6CA1\u6709\u4E0E\u5F53\u524D\u5019\u9009\u5BF9\u5E94\u7684\u5DF2\u5B8C\u6210\u5F00\u53D1\u5B9E\u6D4B\u3002": "No completed development test matches the current candidate.",
  "\u590D\u6838\u5019\u9009\u4E0E\u672C\u673A\u6279\u51C6\u5E76\u5B9E\u6D4B\u7684\u6E05\u5355\u6216\u811A\u672C\u6307\u7EB9\u4E0D\u4E00\u81F4\u3002": "The review candidate does not match the locally approved and tested manifest or script fingerprints.",
  "\u4EC5\u652F\u6301\u5F53\u524D\u5DE5\u4F5C\u533A\u7684 API \u5B9E\u9A8C\u3002": "Only API experiments in the current workspace are supported.",
  "\u5F00\u53D1\u9A8C\u8BC1\u9700\u8981\u5DF2\u6838\u9A8C\u7684 SSH \u5B9E\u9A8C\u4E3B\u673A\u3002": "Development validation requires a verified SSH experiment host.",
  "\u5F00\u53D1\u9A8C\u8BC1\u65F6\u95F4\u9884\u7B97\u5DF2\u7528\u5C3D\u3002": "Development validation has reached its time limit.",
  "\u8FDC\u7AEF\u5F00\u53D1\u73AF\u5883\u672A\u5B8C\u6210\u90E8\u7F72\u3002": "Remote development environment deployment is incomplete.",
  "\u7F3A\u5C11\u5019\u9009\u6267\u884C\u6388\u6743\u6307\u7EB9\u3002": "The candidate execution authorization fingerprint is missing.",
  "\u6388\u6743\u540E\u8349\u7A3F\u4E0D\u5B8C\u6574\u3002": "The draft is incomplete after authorization.",
  "\u8FDC\u7AEF\u5F00\u53D1\u9A8C\u8BC1\u672A\u5B8C\u6210\uFF0C\u8BF7\u68C0\u67E5 SSH\u3001\u9A71\u52A8\u548C\u65F6\u95F4\u9884\u7B97\u3002": "Remote validation did not finish. Check SSH, the driver and the time budget.",
  "\u8349\u7A3F\u6821\u9A8C\u56DE\u6267\u5F02\u5E38\uFF0C\u4FDD\u7559\u539F\u7A3F\u3002": "Invalid draft validation response. The original draft was saved.",
  "\u6309\u9700\u8865\u91C7\u672A\u901A\u8FC7\u68C0\u67E5\u3002": "On-demand capture failed validation.",
  "\u8FDC\u7AEF\u5F00\u53D1\u72B6\u6001\u51B2\u7A81\uFF0C\u5DF2\u6682\u505C\u3002": "Paused because of a remote development state conflict.",
  "\u8BC1\u636E\u6587\u4EF6\u7F3A\u5931\u3001\u8FC7\u5927\u6216\u88AB\u91CD\u5B9A\u5411\u3002": "The evidence file is missing, too large or redirected.",
  "\u5F00\u53D1\u6750\u6599\u5305\u542B\u7591\u4F3C\u51ED\u636E\uFF0C\u5DF2\u505C\u6B62\u4F20\u8F93\u3002": "Transfer stopped. The development material may contain credentials.",
  "[\u672C\u5730\u8DEF\u5F84]": "[local path]",
  "[\u5DF2\u9690\u85CF]": "[redacted]",
  "\u5F00\u53D1\u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u8865\u4E01\u3001\u771F\u5B9E\u6743\u91CD\u8BFB\u53D6\u4EE5\u53CA\u4E94\u4E2A\u5FAE\u57FA\u51C6\u51FD\u6570\u3002": "Development validation failed. Check the patch, actual weight loading and all five microbenchmark functions.",
  "\u5B58\u5728\u672A\u786E\u8BA4\u7684\u8865\u91C7\u8D44\u6599\uFF0C\u8BF7\u6838\u5BF9\u73B0\u573A\u3002": "Unconfirmed capture data exists. Check the current state.",
  "\u8865\u91C7\u62A5\u544A\u4E0E\u5B8C\u6210\u8BB0\u5F55\u4E0D\u7B26\u3002": "The capture report does not match the completion record.",
  "\u8865\u91C7\u8BC1\u636E\u7F3A\u5931\u6216\u91CD\u5B9A\u5411\u3002": "Capture evidence is missing or redirected.",
  "\u8865\u91C7\u8F6E\u6B21\u65E0\u6548\u3002": "Invalid capture attempt.",
  "\u672C\u6B21\u5B9E\u9A8C\u672A\u6388\u6743\u81EA\u52A8\u8865\u91C7\u3002": "Automatic capture was not authorized for this experiment.",
  "\u5F00\u53D1\u8BB0\u5F55\u4E0D\u53EF\u91CD\u5B9A\u5411\u3002": "Development records cannot be redirected.",
  "\u8865\u91C7\u671F\u95F4\u51BB\u7ED3\u8F93\u5165\u53D1\u751F\u53D8\u5316\u3002": "Frozen inputs changed during capture.",
  "\u8865\u91C7\u671F\u95F4\u6458\u8981\u53D1\u751F\u53D8\u5316\u3002": "The summary changed during capture.",
  "\u8865\u91C7\u8BC1\u636E\u4E0E\u672C\u8F6E\u6838\u9A8C\u8BB0\u5F55\u4E0D\u7B26\u3002": "Capture evidence does not match the verification record for this run.",
  "\u5DF2\u6709\u590D\u6838\u6750\u6599\u6216\u5019\u9009\u76EE\u5F55\u5F02\u5E38\uFF0C\u8BF7\u5148\u5904\u7406\u73B0\u6709\u8BB0\u5F55\u3002": "Review material already exists or the candidate directory is invalid. Resolve the existing records first.",
  "\u5019\u9009\u6E05\u5355\u53D1\u751F\u53D8\u5316\uFF0C\u505C\u6B62\u5F00\u53D1\u6216\u767B\u8BB0\u3002": "The candidate manifest changed. Development or registration stopped.",
  "\u5B9E\u9A8C\u5F52\u5C5E\u6216\u5019\u9009\u7B56\u7565\u5F02\u5E38\u3002": "Invalid experiment owner or candidate policy.",
  "\u51BB\u7ED3\u7AD9\u70B9\u5185\u5BB9\u5DF2\u53D8\u5316\u3002": "The frozen environment settings changed.",
  "\u51BB\u7ED3\u7684\u5B9E\u6D4B\u95E8\u69DB\u65E0\u6548\u3002": "The frozen test threshold is invalid.",
  "\u5DF2\u6709\u5019\u9009\u5B9E\u9A8C\uFF0C\u4E0D\u80FD\u91CD\u590D\u5F00\u53D1\u3002": "A candidate experiment already exists. Development cannot be repeated.",
  "\u6846\u67B6\u6E90\u7801\u8DEF\u5F84\u4E0E\u51BB\u7ED3\u914D\u7F6E\u4E0D\u4E00\u81F4\u3002": "The framework source path differs from the frozen settings.",
  "\u5B98\u65B9\u6E90\u7801\u6307\u7EB9\u6216\u5DE5\u4F5C\u6811\u53D1\u751F\u53D8\u5316\u3002": "The upstream source fingerprint or working tree changed.",
  "\u6A21\u578B\u8DEF\u5F84\u6216\u5F00\u53D1\u73AF\u5883\u4E0D\u5B89\u5168\u3002": "The model path or development environment is unsafe.",
  "\u6A21\u578B\u6587\u4EF6\u6216\u63A8\u7406\u89E3\u91CA\u5668\u53D1\u751F\u53D8\u5316\u3002": "The model files or inference interpreter changed.",
  "\u5F00\u53D1\u671F\u95F4\u7AD9\u70B9\u53D1\u751F\u53D8\u5316\u3002": "The environment changed during development.",
  "\u5B9E\u9A8C\u8865\u91C7\u6388\u6743\u65E0\u6548\u3002": "Invalid capture permissions for this experiment.",
  "\u6309\u9700\u8865\u91C7\u6388\u6743\u65E0\u6548\u3002": "Invalid on-demand capture permissions.",
  "\u8865\u91C7\u8BB0\u5F55\u4E0D\u53EF\u91CD\u5B9A\u5411\u3002": "Capture records cannot be redirected.",
  "\u8865\u91C7\u5B58\u5728\u672A\u5B8C\u6210\u7684\u8BB0\u5F55\u3002": "Some capture records are incomplete.",
  "\u8865\u91C7\u672A\u5B8C\u6210\u6216\u6458\u8981\u4E22\u5931\uFF0C\u4FDD\u7559\u73B0\u573A\u3002": "Capture is incomplete or the summary is missing. State was preserved.",
  "\u81EA\u4E3B\u7814\u7A76\u4E0D\u5141\u8BB8\u79FB\u690D\u6216\u590D\u7528\u5DF2\u6709\u8865\u4E01\u3002": "Autonomous research cannot port or reuse existing patches.",
  "\u9010\u5C42\u8865\u91C7\u6458\u8981\u5DF2\u53D8\u5316\u3002": "The per-layer capture summary changed.",
  "\u6309\u9700\u8865\u91C7\u6458\u8981\u53D1\u751F\u53D8\u5316\u3002": "The on-demand capture summary changed.",
  "\u6E90\u7801\u6E05\u5355\u5F02\u5E38\u6216\u8FC7\u5927\u3002": "The source file list is invalid or too large.",
  "\u5F00\u53D1\u4E0A\u4E0B\u6587\u8FC7\u5927\u6216\u5305\u542B\u975E\u6587\u672C\u8D44\u6599\u3002": "The development context is too large or contains non-text material.",
  "\u672A\u6388\u6743\u6309\u9700\u8865\u91C7\u6216\u5F53\u524D\u8BC1\u636E\u5DF2\u53D8\u5316\u3002": "On-demand capture is not authorized or the current evidence changed.",
  "\u8865\u91C7\u671F\u95F4\u51BB\u7ED3\u8F93\u5165\u6216\u6458\u8981\u53D1\u751F\u53D8\u5316\u3002": "Frozen inputs or the summary changed during capture.",
  "\u8865\u91C7\u62A5\u544A\u4E0E\u7533\u8BF7\u4E0D\u7B26\u3002": "The capture report does not match the request.",
  "\u5B9E\u6D4B\u811A\u672C\u4E0E\u6279\u51C6\u7684\u5019\u9009\u4E0D\u7B26\u3002": "The test script does not match the approved candidate.",
  "\u5B9E\u6D4B\u5C42\u6216 CUDA \u8BBE\u5907\u8BC1\u636E\u4E0D\u7B26\u3002": "Evidence for the tested layer or CUDA device does not match.",
  "\u7B7E\u540D\u5F52\u5C5E\u4E0E\u672C\u8F6E S2 \u4E0D\u7B26\u3002": "Signature attribution differs from S2 for this run.",
  "M={0}\uFF0C\u6700\u4F4E\u51B7\u7F13\u5B58\u52A0\u901F\u6BD4 {1} \u500D\uFF0C\u5168\u547D\u4E2D\u6536\u76CA\u4E0A\u754C {2}\uFF0C\u95E8\u69DB {3}\u3002": "M={0}: minimum cold-cache speedup {1}\xD7, maximum gain at 100% hits {2}, threshold {3}.",
  "\u6A21\u578B\u5206\u7247\u5934\u53D1\u751F\u53D8\u5316\u3002": "The model shard header changed.",
  "\u65E0\u6CD5\u76D1\u542C\u6A21\u578B\u5206\u7247\u7684\u8BBF\u95EE\uFF0C\u8BF7\u68C0\u67E5 Linux inotify \u914D\u989D\u3002": "Cannot monitor model shard access. Check the Linux inotify quota.",
  "\u65E0\u6CD5\u6838\u9A8C\u771F\u5B9E\u5C42\u6743\u91CD\u8BBF\u95EE\u3002": "Cannot verify access to the actual layer weights.",
  "\u663E\u5361\u5F55\u5236\u5931\u8D25\uFF1ATriton \u5728 CUDA Graph \u5F55\u5236\u671F\u95F4\u5C1D\u8BD5\u5378\u8F7D\u5185\u6838\u3002\u82E5\u5728 run \u5185\u5B9A\u4E49\u4E86 @triton.jit\uFF0C\u8BF7\u79FB\u81F3 patch.py \u6A21\u5757\u9876\u5C42\u5E76\u590D\u7528\uFF0C\u7981\u6B62\u5173\u95ED\u5F55\u5236\u6216\u6539\u53D8\u8BA1\u65F6\u3002": "GPU capture failed: Triton tried to unload a kernel during CUDA Graph capture. Move any @triton.jit definitions inside run to the top level of patch.py and reuse them. Do not disable capture or change timing.",
  "CASE_METADATA.source.layer \u5FC5\u987B\u662F\u672C\u8F6E\u6743\u91CD\u7D22\u5F15\u4E2D\u7684\u5B8C\u6574\u5C42\u540D\u6216\u5F20\u91CF\u540D\u3002": "CASE_METADATA.source.layer must be a full layer or tensor name from this run\u2019s weight index.",
  "\u9884\u68C0\u540E\u5019\u9009\u811A\u672C\u53D1\u751F\u53D8\u5316\u3002": "The candidate script changed after preflight.",
  "\u5F00\u53D1\u9884\u68C0\u76EE\u5F55\u5305\u542B\u672A\u9884\u671F\u7684\u6587\u4EF6\u3002": "The development preflight directory contains unexpected files.",
  "\u5B8C\u6574\u5FAE\u57FA\u51C6\u672A\u6B63\u5E38\u5B8C\u6210\uFF0C\u8BF7\u68C0\u67E5 GPU\u3001\u9501\u548C\u9A71\u52A8\u65E5\u5FD7\u3002": "The full microbenchmark did not finish normally. Check the GPU, locks and driver logs.",
  "\u672A\u89C2\u6D4B\u5230\u5FAE\u57FA\u51C6\u8BFB\u53D6\u58F0\u660E\u5C42\u5BF9\u5E94\u7684\u771F\u5B9E\u6743\u91CD\u5206\u7247\uFF0C\u8BF7\u68C0\u67E5 make_inputs \u548C\u5C42\u540D\u3002": "No read was observed for the declared layer\u2019s weight shard. Check make_inputs and the layer name.",
  "\u5F00\u53D1\u5019\u9009\u7F16\u53F7\u4E0D\u7B26\u3002": "Development candidate ID mismatch.",
  "\u5F00\u53D1\u56DE\u6267\u76EE\u5F55\u4E0D\u53EF\u91CD\u5B9A\u5411\u3002": "The development receipt directory cannot be redirected.",
  "\u5F00\u53D1\u8BC1\u636E\u5DF2\u53D8\u5316\uFF0C\u5FC5\u987B\u91CD\u65B0\u5206\u6790\u5E76\u6388\u6743\u3002": "Development evidence changed. Repeat the analysis and authorize it again.",
  "\u5F00\u53D1\u8BC1\u636E\u6216\u53EF\u6267\u884C\u4EE3\u7801\u4E0E\u6388\u6743\u6307\u7EB9\u4E0D\u7B26\u3002": "The development evidence or executable code does not match the authorized fingerprint.",
  "\u5B9E\u6D4B\u76EE\u5F55\u4E0D\u53EF\u91CD\u5B9A\u5411\u3002": "The test directory cannot be redirected.",
  "\u590D\u6838\u7248\u672C\u4E0E\u5DF2\u6D4B\u5019\u9009\u4E0D\u4E00\u81F4\u3002": "The reviewed version does not match the tested candidate.",
  "\u53D1\u5E03\u6E05\u5355\u4E0E\u5B9E\u6D4B\u7248\u672C\u4E0D\u4E00\u81F4\u3002": "The release manifest does not match the tested version.",
  "\u5F00\u53D1\u5B9E\u6D4B\u56DE\u6267\u4E0E\u6388\u6743\u7248\u672C\u4E0D\u7B26\u3002": "The development test receipt does not match the authorized version.",
  "\u53EA\u652F\u6301\u5DF2\u6279\u51C6\u7684\u5F00\u53D1\u5B9E\u6D4B\u3002": "Only approved development tests are supported.",
  "\u5F00\u53D1\u5B9E\u6D4B\u671F\u95F4\u51BB\u7ED3\u8F93\u5165\u53D1\u751F\u53D8\u5316\u3002": "Frozen inputs changed during the development test.",
  "\u5B9E\u9A8C\u7F16\u53F7\u65E0\u6548\u3002": "Invalid experiment ID.",
  "\u8FDC\u7AEF\u90E8\u7F72\u8DEF\u5F84\u5F02\u5E38\u3002": "Invalid remote deployment path.",
  "\u5B9E\u9A8C\u4E0D\u5B58\u5728\u6216\u5DF2\u88AB\u91CD\u5B9A\u5411\u3002": "The experiment does not exist or was redirected.",
  "\u8349\u7A3F\u4E0E\u5DF2\u6279\u51C6\u7684\u5019\u9009\u4E0D\u518D\u4E00\u81F4\u3002": "The draft no longer matches the approved candidate.",
  "\u5F00\u53D1\u64CD\u4F5C\u5DF2\u8D85\u65F6\u6216\u4E2D\u65AD\u3002": "The development operation timed out or was interrupted.",
  "\u5DF2\u6709\u5F00\u53D1\u6216\u9636\u6BB5\u64CD\u4F5C\u6B63\u5728\u6267\u884C\u3002": "A development or stage operation is already in progress.",
  "\u8FDC\u7AEF\u5F00\u53D1\u8BC1\u636E\u4E0D\u5B8C\u6574\u6216\u73AF\u5883\u5F02\u5E38\uFF0C\u8BF7\u6838\u5BF9\u90E8\u7F72\u4E0E\u5B9E\u9A8C\u72B6\u6001\u3002": "Remote development evidence is incomplete or the environment is invalid. Check the deployment and experiment status.",
  // Draft diagnostics shown with file and line references
  "plan.json \u5FC5\u987B\u6709\u5C0F\u5199\u6B63\u6574\u6570 n\u3001k\uFF0C\u53EA\u6709 CASE_METADATA \u4F7F\u7528\u5927\u5199 N\u3001K\u3002": "Use lowercase n and k with positive integer values in plan.json. Only CASE_METADATA uses uppercase N and K.",
  "plan.json \u5FC5\u987B\u662F\u6709\u6548\u7684 JSON \u5BF9\u8C61\u3002": "plan.json must be a valid JSON object.",
  "plan.json \u4E0D\u80FD\u586B\u5199\u9A8C\u6536\u7ED3\u8BBA\u3001\u5B9E\u6D4B\u5206\u6570\u3001\u8C41\u514D\u6216\u6587\u4EF6\u6307\u7EB9\u3002": "Do not include acceptance verdicts, test scores, exemptions or file fingerprints in plan.json.",
  "plan.json \u5F53\u524D\u672A\u9009\u4E2D\u53EF\u5F15\u7528\u7684\u77E5\u8BC6\u6761\u76EE\uFF0C\u4E0D\u80FD\u586B\u5199 knowledge\u3002": "No knowledge entry is selected. Omit knowledge from plan.json.",
  "plan.json development_type \u987B\u4E3A dispatch\u3001modify_kernel \u6216 new_kernel\u3002": "plan.json: development_type must be dispatch, modify_kernel or new_kernel.",
  "plan.json knowledge \u987B\u8BF4\u660E\u5B9E\u9645\u91C7\u7528\u7684\u77E5\u8BC6\u6761\u76EE id \u53CA\u4F9D\u636E reason\u3002": "plan.json: knowledge must include the id of the entry used and the reason for using it.",
  "plan.json type_reason \u9700\u8981 8 \u81F3 8192 \u5B57\u7684\u4F9D\u636E\u3002": "plan.json: type_reason must explain the choice in 8\u20138192 characters.",
  "plan.json \u5FC5\u987B\u6709\u5C0F\u5199\u6B63\u6574\u6570 n\u3001k\uFF0C\u6700\u5927 1048576\u3002CASE_METADATA \u7528\u5927\u5199 N\u3001K\u3002": "plan.json: use lowercase n and k with positive integer values up to 1048576. Use uppercase N and K in CASE_METADATA.",
  "plan.json m_values \u987B\u4E3A 1 \u81F3 64 \u4E2A\u53BB\u91CD\u5347\u5E8F\u7684\u6B63\u6574\u6570\uFF0C\u6700\u5927 1048576\u3002": "plan.json: m_values must contain 1\u201364 distinct positive integers in ascending order, each at most 1048576.",
  "plan.json kernel_lines \u5FC5\u987B\u5F15\u7528\u672C\u8F6E\u89E3\u7801\u9636\u6BB5\u7684\u771F\u5B9E\u884C\u53F7\uFF0C\u9650 1 \u81F3 64 \u9879\u3002": "plan.json: kernel_lines must reference 1\u201364 actual decode rows from this run.",
  "plan.json kernel_lines \u6240\u9009\u7B7E\u540D\u4E0D\u8DB3\u4EE5\u8FBE\u5230\u672C\u8F6E\u6700\u4F4E\u6536\u76CA\u4E0A\u754C\u3002": "plan.json: even the maximum gain from the signatures in kernel_lines falls below this run\u2019s minimum.",
  "plan.json source_lines \u987B\u63D0\u4F9B 1 \u81F3 6 \u5904\u771F\u5B9E\u6E90\u7801\u5B9A\u4F4D\u3002": "plan.json: source_lines must specify 1\u20136 actual source locations.",
  "\u6E90\u7801\u6E05\u5355\u7F3A\u5931\u6216\u5F02\u5E38\uFF0C\u4FDD\u7559\u539F\u7A3F\u3002": "The source file list is missing or invalid. The original draft was saved.",
  "plan.json source_lines[{0}] \u53EA\u80FD\u5F15\u7528\u672C\u8F6E files.txt \u5217\u51FA\u7684 srt \u6E90\u7801\u3002": "plan.json source_lines[{0}]: reference only srt source files listed in this run\u2019s files.txt.",
  "plan.json source_lines[{0}] \u5F15\u7528\u884C\u53F7\u8D8A\u754C\u6216\u8D85\u8FC7 80 \u884C\u3002": "plan.json source_lines[{0}]: the line range is out of bounds or exceeds 80 lines.",
  "{0}.py:{1} \u7981\u6B62\u8BBF\u95EE\u7CFB\u7EDF\u6A21\u5757\u3001\u8BFB\u5199\u6587\u4EF6\u6216\u4F7F\u7528\u7F51\u7EDC\u3002": "{0}.py:{1} System module access, file I/O and network use are not allowed.",
  "{0}.py:{1} \u8349\u7A3F\u5305\u542B\u4E0D\u5141\u8BB8\u7684\u6A21\u5757\u8BBF\u95EE\u3002": "{0}.py:{1} The draft accesses a prohibited module.",
  "{0}.py:{1} \u7981\u6B62\u4F20\u9012\u7CFB\u7EDF\u6A21\u5757\u3002": "{0}.py:{1} Passing system modules is not allowed.",
  "{0}.py:{1} \u53EA\u80FD\u8BFB\u53D6\u8865\u4E01\u5F00\u5173\u6216\u6A21\u578B\u4F4D\u7F6E\u3001\u62FC\u63A5\u8DEF\u5F84\u3002": "{0}.py:{1} Only reading the patch flag or model location and joining paths are allowed.",
  "{0}.py:{1} \u53EA\u80FD\u8BFB\u53D6\u8865\u4E01\u5F00\u5173\u6216\u6A21\u578B\u4F4D\u7F6E\u3002": "{0}.py:{1} Only the patch flag or model location can be read.",
  "patch.py:{0} \u5728 run \u5185\u65B0\u5EFA Triton \u5185\u6838\u6709\u663E\u5361\u5F55\u5236\u5931\u6548\u98CE\u9669\u3002\u8BF7\u628A\u5BFC\u5165\u548C\u5185\u6838\u5B9A\u4E49\u79FB\u5230\u6A21\u5757\u9876\u5C42\u590D\u7528\uFF0C\u4FDD\u7559\u5F55\u5236\u548C\u539F\u8BA1\u65F6\u3002": "patch.py:{0} Creating a Triton kernel inside run may invalidate GPU capture. Move imports and kernel definitions to module scope for reuse. Keep capture and timing unchanged.",
  "functions.py:{0} {1} \u8C03\u7528\u7684\u51FD\u6570\u5728 patch.py \u4E2D\u672A\u5B9A\u4E49\uFF0C\u8BF7\u6838\u5BF9\u51FD\u6570\u540D\u3002": "functions.py:{0} {1} calls a function not defined in patch.py. Check the function name.",
  "functions.py:{0} {1} \u8C03\u7528\u53C2\u6570\u4E0E patch.py:{2} \u7684\u51FD\u6570\u5B9A\u4E49\u4E0D\u7B26\u3002": "functions.py:{0} Arguments in {1} do not match the function definition at patch.py:{2}.",
  "{0}.py:{1} \u8BED\u6CD5\u9519\u8BEF\uFF0C\u8BF7\u68C0\u67E5\u7B2C {2} \u5217\u9644\u8FD1": "{0}.py:{1} Syntax error near column {2}.",
  "{0}.py \u7ED3\u6784\u5D4C\u5957\u8FC7\u6DF1\uFF0C\u65E0\u6CD5\u5B8C\u6210\u9759\u6001\u68C0\u67E5\u3002": "{0}.py: nesting is too deep for static checks.",
  "{0}.py \u65E0\u6CD5\u5B8C\u6210\u9759\u6001\u89E3\u6790\u3002": "{0}.py: static parsing failed.",
  "plan.json development_type \u4E0E patch.py \u7684 Triton \u5185\u6838\u4E0D\u7B26\uFF0C\u4E0D\u80FD\u586B dispatch\u3002": "plan.json: development_type cannot be dispatch because patch.py contains a Triton kernel.",
  'patch.py \u987B\u5B9A\u4E49\u552F\u4E00\u7684 FLAG = "CAND_DRAFT"\u3002': 'patch.py must define FLAG = "CAND_DRAFT" exactly once.',
  "patch.py \u7F3A\u5C11 apply(log)\u3002": "patch.py is missing apply(log).",
  "patch.py \u7F3A\u5C11\u8865\u4E01\u5F00\u5173\u68C0\u67E5\u3002": "patch.py does not check the patch flag.",
  "patch.py \u987B\u7528 apply(log) \u7684\u56DE\u8C03\u8BB0\u5F55\u6BCF\u6B21\u547D\u4E2D\u53CA\u672A\u547D\u4E2D\u7684 hit/M/N/K\u3002": "patch.py must use the apply(log) callback to record hit/M/N/K for every hit and miss.",
  "functions.py:{0} CASE_METADATA \u5FC5\u987B\u662F\u5B57\u5178\u5B57\u9762\u91CF\u3002": "functions.py:{0} CASE_METADATA must be a dictionary literal.",
  "functions.py:{0} CASE_METADATA \u7684 N\u3001K \u5FC5\u987B\u4E0E\u65B9\u6848\u4E00\u81F4\u3002": "functions.py:{0} N and K in CASE_METADATA must match the plan.",
  "functions.py:{0} source \u987B\u6307\u5B9A\u771F\u5B9E\u6A21\u578B\u540D checkpoint\u3001\u771F\u5B9E\u5C42 layer\u3001real_model \u548C checkpoint \u6743\u91CD\u3002": "functions.py:{0} source must specify the actual model name (checkpoint), layer (layer), real_model and checkpoint weights.",
  "functions.py:{0} CASE_METADATA \u7F3A\u5C11\u6709\u6548\u7684 {1}\u3002": "functions.py:{0} CASE_METADATA is missing a valid {1}.",
  "functions.py:{0} reference_kind \u7F3A\u5C11\u9002\u7528\u7684\u9AD8\u7CBE\u5EA6\u53C2\u8003\u3002": "functions.py:{0} reference_kind must specify a suitable high-precision reference.",
  "functions.py:{0} \u9876\u5C42\u53EA\u586B\u5199 CASE_METADATA \u548C\u4E94\u4E2A\u51FD\u6570\uFF0C\u5BFC\u5165\u653E\u51FD\u6570\u5185\u3002": "functions.py:{0} Keep only CASE_METADATA and the five functions at module scope. Put imports inside functions.",
  "functions.py:{0} {1} \u91CD\u590D\u5B9A\u4E49\u3002": "functions.py:{0} Duplicate definition of {1}.",
  "functions.py \u7F3A\u5C11 {0}\u3002": "functions.py is missing {0}.",
  "functions.py \u987B\u5B9E\u73B0\u6D4B\u8BD5\u51FD\u6570\uFF0C\u4E0D\u80FD\u4FDD\u7559 NotImplementedError\u3002": "Implement the test functions in functions.py. Remove NotImplementedError.",
  "functions.py make_inputs \u5FC5\u987B\u8BFB\u53D6 PAA_DEV_MODEL_DIR\u3002": "functions.py: make_inputs must read PAA_DEV_MODEL_DIR.",
  "functions.py make_inputs \u5FC5\u987B\u7528 safetensors \u52A0\u8F7D\u771F\u5B9E\u6743\u91CD\u3002": "functions.py: make_inputs must use safetensors to load actual weights.",
  "functions.py {0} \u5FC5\u987B\u5BFC\u5165\u5E76\u8C03\u7528\u5B9E\u9645\u8865\u4E01\u3002": "functions.py: {0} must import and call the actual patch.",
  "{0} \u4E0D\u80FD\u5305\u542B\u7CFB\u7EDF\u8DEF\u5F84\u3001\u51ED\u636E\u3001\u7F51\u7EDC\u5730\u5740\u6216\u81EA\u5B9A\u4E49\u6E90\u7801\u7F16\u7801\u3002": "{0} must not contain system paths, credentials, network addresses or custom source encodings.",
  "{0}.py \u5171 {1} \u5904\uFF0C\u884C\u53F7\u8FC7\u591A\uFF0C\u4EC5\u5217\u9996\u5904 {2}\u3002{3}": "{0}.py: {1} occurrences. Only the first line ({2}) is shown. {t3}",
  "\u8BCA\u65AD\u8FC7\u591A\uFF0C\u672A\u5217\u5168\uFF0C\u8BF7\u5148\u4FEE\u590D\u4EE5\u4E0A\u95EE\u9898\u3002": "Some diagnostics were omitted. Fix the issues above first.",
  "\u9A71\u52A8\u6A21\u677F\u63A5\u53E3\u4E0D\u4E00\u81F4\uFF0C\u4FDD\u7559\u539F\u7A3F\u3002": "Driver template interface mismatch. The original draft was saved.",
  "\u6D4B\u8BD5\u6A21\u677F\u65E0\u6CD5\u8BFB\u53D6\u6216\u89E3\u6790\uFF0C\u4FDD\u7559\u539F\u7A3F\u3002": "Cannot read or parse the test template. The original draft was saved.",
  "\u6253\u5305\u6750\u6599\u8BFB\u5199\u5931\u8D25\uFF0C\u4FDD\u7559\u539F\u7A3F\u3002": "Could not read or write package files. The original draft was saved.",
  "{0}.py:{1} \u5B58\u5728\u4E0D\u5141\u8BB8\u7684\u6A21\u5757\u5BFC\u5165\uFF0C\u4E0D\u80FD\u4F7F\u7528\u76F8\u5BF9\u5BFC\u5165": "{0}.py:{1} Relative imports are not allowed.",
  "{0}.py:{1} \u5B58\u5728\u4E0D\u5141\u8BB8\u7684\u6A21\u5757\u5BFC\u5165\uFF0C\u8BF7\u6838\u5BF9\u5141\u8BB8\u7684\u6A21\u5757\u5217\u8868": "{0}.py:{1} Prohibited import. Check the list of allowed modules.",
  "{0}.py:{1} \u5B58\u5728\u4E0D\u5141\u8BB8\u7684\u6A21\u5757\u5BFC\u5165\uFF0C\u4E0D\u80FD\u4F7F\u7528 *": "{0}.py:{1} Wildcard imports (*) are not allowed.",
  "{0}.py:{1} \u53EA\u63A5\u53D7 import os\uFF0C\u4E0D\u80FD\u4F7F\u7528\u522B\u540D\u6216 from \u5BFC\u5165": "{0}.py:{1} Use import os without aliases or from imports.",
  "{0}.py:{1} \u5B58\u5728\u4E0D\u5141\u8BB8\u7684\u52A8\u6001\u8C03\u7528\uFF0C\u4E0D\u80FD\u4F7F\u7528\u53CC\u4E0B\u5212\u7EBF\u5F00\u5934\u7684\u540D\u79F0": "{0}.py:{1} Names beginning with a double underscore are not allowed in dynamic calls.",
  "{0}.py:{1} \u5B58\u5728\u4E0D\u5141\u8BB8\u7684\u52A8\u6001\u8C03\u7528 {2}": "{0}.py:{1} Prohibited dynamic call: {2}.",
  "{0}.py:{1} \u5B58\u5728\u4E0D\u5141\u8BB8\u7684\u7CFB\u7EDF\u6216\u6587\u4EF6\u64CD\u4F5C\uFF0C\u4E0D\u80FD\u8BBF\u95EE\u53CC\u4E0B\u5212\u7EBF\u5F00\u5934\u7684\u5C5E\u6027": "{0}.py:{1} Access to attributes beginning with a double underscore is not allowed.",
  "{0}.py:{1} \u5B58\u5728\u4E0D\u5141\u8BB8\u7684\u7CFB\u7EDF\u6216\u6587\u4EF6\u64CD\u4F5C {2}": "{0}.py:{1} Prohibited system or file operation: {2}.",
  "{0}.py:{1} os \u53EA\u80FD\u8BFB\u53D6\u5F00\u5173\u3001\u6A21\u578B\u4F4D\u7F6E\u6216\u62FC\u63A5\u8DEF\u5F84\uFF0C\u8BF7\u4F7F\u7528 getenv\u3001environ \u6216 path": "{0}.py:{1} Use only os.getenv, os.environ or os.path to read the flag or model location or to join paths.",
  "{0}.py:{1} \u7981\u6B62\u786C\u7F16\u7801\u670D\u52A1\u5668\u8DEF\u5F84\u3001\u51ED\u636E\u6216\u7F51\u7EDC\u5730\u5740": "{0}.py:{1} Do not hard-code server paths, credentials or network addresses.",
  "CASE_METADATA \u7684 N\u3001K \u5FC5\u987B\u4E0E\u65B9\u6848\u4E00\u81F4": "N and K in CASE_METADATA must match the plan.",
  "\u5FC5\u987B\u6307\u5B9A\u771F\u5B9E\u6743\u91CD\u548C\u6A21\u578B\u5C42": "Specify actual weights and a model layer.",
  "\u7F3A\u5C11\u9002\u7528\u7684\u9AD8\u7CBE\u5EA6\u53C2\u8003": "No suitable high-precision reference is available.",
  "functions.py \u9876\u5C42\u53EA\u586B\u5199\u5B57\u5178\u548C\u4E94\u4E2A\u51FD\u6570\uFF0C\u5BFC\u5165\u653E\u51FD\u6570\u5185": "Keep only the dictionary and five functions at module scope in functions.py. Put imports inside functions.",
  "\u51FD\u6570\u6216\u5143\u6570\u636E\u91CD\u590D": "Duplicate function or metadata.",
  "\u987B\u5B9E\u73B0\u4E94\u4E2A\u51FD\u6570\u5E76\u4ECE PAA_DEV_MODEL_DIR \u52A0\u8F7D\u771F\u5B9E\u5C42": "Implement all five functions and load an actual layer from PAA_DEV_MODEL_DIR.",
  "candidate \u548C candidate_off \u5FC5\u987B\u8C03\u7528\u771F\u5B9E\u8865\u4E01": "candidate and candidate_off must call the actual patch.",
  "\u9A71\u52A8\u6A21\u677F\u63A5\u53E3\u4E0D\u4E00\u81F4": "Driver template interface mismatch.",
  "\u7F3A\u5C11\u6216\u8D85\u51FA\u9650\u5236\u7684\u8349\u7A3F\u6587\u4EF6 {0}": "Draft file missing or over the size limit: {0}.",
  "\u9700\u8981\u6709\u6548\u7684\u5F00\u53D1\u7C7B\u578B\u548C 8 \u81F3 8192 \u5B57\u7684\u4F9D\u636E": "Provide a valid development type and explain it in 8\u20138192 characters.",
  "\u5FC5\u987B\u58F0\u660E\u6709\u6548\u3001\u53BB\u91CD\u5E76\u5347\u5E8F\u7684 M/N/K": "Specify valid, distinct M/N/K values in ascending order.",
  "\u5FC5\u987B\u5F15\u7528\u672C\u8F6E\u89E3\u7801\u9636\u6BB5\u771F\u5B9E\u884C\u53F7": "Reference actual decode rows from this run.",
  "\u6240\u9009\u7B7E\u540D\u4E0D\u8DB3\u4EE5\u8FBE\u5230\u672C\u8F6E\u6700\u4F4E\u6536\u76CA\u4E0A\u754C": "Even the maximum gain from the selected signatures falls below this run\u2019s minimum.",
  "\u987B\u63D0\u4F9B 1 \u81F3 6 \u5904\u771F\u5B9E\u6E90\u7801\u5B9A\u4F4D": "Provide 1\u20136 actual source locations.",
  "\u53EA\u80FD\u5F15\u7528 context \u5185\u7684\u6846\u67B6\u6E90\u7801": "Reference only framework source code in context.",
  "\u5F15\u7528\u884C\u53F7\u8D8A\u754C\u6216\u4E00\u6B21\u5F15\u7528\u8FC7\u957F": "The line range is out of bounds or too long.",
  "\u8865\u4E01\u5FC5\u987B\u4F7F\u7528 CAND_DRAFT \u5360\u4F4D\u5F00\u5173": "The patch must use the CAND_DRAFT placeholder flag.",
  "\u7F3A\u5C11 FLAG \u6216 apply(log)": "Missing FLAG or apply(log).",
  "\u7F3A\u5C11\u8865\u4E01\u5F00\u5173\u68C0\u67E5": "The patch flag is not checked.",
  "\u5FC5\u987B\u7528 apply(log) \u7684\u56DE\u8C03\u8BB0\u5F55\u76EE\u6807\u7B97\u5B50\u6BCF\u6B21\u547D\u4E2D\u53CA\u672A\u547D\u4E2D\u7684 hit/M/N/K": "Use the apply(log) callback to record hit/M/N/K for every hit and miss on the target operator.",
  // Task creation, control and API errors
  "\u4EFB\u52A1\u4E0D\u5B58\u5728": "Task not found.",
  "\u4EFB\u52A1\u5DF2\u7ED3\u675F\uFF0C\u65E0\u6CD5\u53D6\u6D88": "The task has ended and cannot be canceled.",
  "\u5DF2\u53D6\u6D88\uFF0C\u505C\u6B62\u540E\u7EED\u63A8\u8FDB": "Canceled. No further steps will run.",
  "\u8BE5\u4EFB\u52A1\u6B63\u5728\u5904\u7406\u4E0A\u4E00\u6B21\u64CD\u4F5C": "The previous action is still in progress for this task.",
  "\u8BE5\u4EFB\u52A1\u5F53\u524D\u4E0D\u9700\u8981\u5BA1\u6279": "This task does not currently need approval.",
  "\u6574\u6539\u51B3\u5B9A {0} \u4E0D\u9002\u7528\u5F53\u524D\u6B65\u9AA4\uFF1B\u53EF\u9009\uFF1A{1}": "Decision {0} does not apply to this step. Available choices: {1}.",
  "\u4EBA\u5DE5\u9A73\u56DE\uFF1A\u672A\u8BF4\u660E\u539F\u56E0": "Rejected manually. No reason given.",
  "\u4EBA\u5DE5\u9A73\u56DE\uFF1A{0}": "Rejected manually: {0}",
  "\u4EFB\u52A1\u8BB0\u5F55\u7F3A\u5C11 PAA run_id\uFF0C\u65E0\u6CD5\u7EE7\u7EED": "Cannot continue. The task record is missing the PAA run_id.",
  "\u62A5\u544A\u53E3\u5F84\uFF1A\u4E3B\u76EE\u6807\u8FBE\u6807\u4E14\u6240\u6709\u975E\u52A3\u9879\u901A\u8FC7\u624D\u7B97\u6210\u529F\uFF1B\u300C\u8BC1\u636E\u4E0D\u8DB3\u300D\u4E0D\u7B49\u4E8E\u53D8\u5DEE\uFF0C\u662F\u6837\u672C\u91CF\u4E0D\u8DB3\u4EE5\u5224\u5B9A\u3002": "Success requires meeting the primary target and passing every non-inferiority check. \u201CInsufficient evidence\u201D means the sample is too small to decide, not that performance declined.",
  "\u58F3\u8FDB\u7A0B\u91CD\u542F\uFF0C\u4EFB\u52A1\u4E2D\u65AD": "The task was interrupted when the host process restarted.",
  "\u6309\u9700\u8865\u91C7\u7F3A\u5C11\u6709\u6548\u6388\u6743": "On-demand capture requires valid authorization.",
  "\u4E0D\u80FD\u4FEE\u6539\u5DF2\u521B\u5EFA\u4EFB\u52A1\u7684\u8865\u91C7\u6388\u6743": "Capture permissions cannot be changed after task creation.",
  "\u6309\u9700\u8865\u91C7\u9700\u8981\u540C\u65F6\u63D0\u4EA4 auto_capture=true": "On-demand capture also requires auto_capture=true.",
  "auto_capture \u5FC5\u987B\u662F\u5E03\u5C14\u503C": "auto_capture must be a boolean.",
  "\u6309\u9700\u8865\u91C7\u9700\u8981\u540C\u65F6\u63D0\u4EA4 auto_capture=true \u548C capture_policy=on_demand": "On-demand capture requires both auto_capture=true and capture_policy=on_demand.",
  "\u5B9E\u9A8C\u8BB0\u5F55\u8BFB\u53D6\u5931\u8D25": "Could not read the experiment record.",
  "\u5B9E\u9A8C\u6587\u4EF6\u65E0\u6CD5\u8BFB\u53D6\uFF0C\u8BF7\u6838\u5BF9\u8BE5\u5B9E\u9A8C\u8BB0\u5F55": "Cannot read the experiment files. Check the experiment record.",
  "\u670D\u52A1\u5668\u6A21\u677F\u672A\u914D\u7F6E\u6A21\u578B\u76EE\u5F55": "The server template has no model directory configured.",
  "\u8BE5\u63D0\u4EA4\u7F16\u53F7\u5DF2\u7528\u4E8E\u4E0D\u540C\u7684\u6A21\u578B\u6216\u5361\u6570": "This submission ID was used with a different model or GPU count.",
  "\u8BE5\u63D0\u4EA4\u7F16\u53F7\u5DF2\u7531\u53E6\u4E00\u4EFB\u52A1\u5165\u53E3\u4F7F\u7528": "This submission ID was used through a different task entry point.",
  "\u8BE5\u63D0\u4EA4\u7F16\u53F7\u5DF2\u7528\u4E8E\u4E0D\u540C\u7684\u81EA\u52A8\u8865\u91C7\u6388\u6743": "This submission ID was used with different automatic capture permissions.",
  "PAA run \u4E0D\u5B58\u5728": "PAA run not found.",
  "\u8BFB\u53D6 PAA run \u5931\u8D25": "Could not read the PAA run.",
  "\u5F00\u53D1\u8FDB\u7A0B\u5DF2\u7ED3\u675F\uFF0C\u4FDD\u7559\u8349\u7A3F\uFF0C\u53EF\u63A5\u7EED\u68C0\u67E5": "The development process ended. The draft was saved for further checks.",
  "\u8BF7\u4F7F\u7528\u670D\u52A1\u5668\u6A21\u578B\u6807\u8BC6\u6216\u5B8C\u6574\u76EE\u5F55\u3001tpot\u3001\u6B63\u6574\u6570 GPU \u5361\u6570\uFF0Cbase_image=sglang:baseline\uFF08\u4F7F\u7528\u5DF2\u914D\u7F6E\u57FA\u7EBF\u73AF\u5883\uFF09\uFF1B\u5C1A\u672A\u63A5\u5165\uFF1A{0}": "Use a server model ID or full directory, tpot, a positive integer GPU count and base_image=sglang:baseline (the configured baseline environment). Not yet supported: {0}.",
  "\u672A\u914D\u7F6E PAA \u63D0\u5355": "PAA task submission is not configured.",
  "\u521B\u5EFA PAA run \u5931\u8D25": "Could not create the PAA run.",
  "\u91CA\u653E\u542F\u52A8\u9884\u7559\u5931\u8D25": "Could not release the startup reservation.",
  "\u672A\u914D\u7F6E PAA run": "PAA runs are not configured.",
  "\u8BFB\u53D6\u6A21\u578B\u76EE\u5F55\u5931\u8D25": "Could not read the model directory.",
  "\u672A\u914D\u7F6E PAA \u6A21\u578B\u9884\u68C0": "PAA model preflight is not configured.",
  "\u8BF7\u9009\u62E9\u6A21\u578B\u6216\u586B\u5199\u670D\u52A1\u5668\u4E0A\u7684\u5B8C\u6574\u6A21\u578B\u76EE\u5F55\uFF0C\u4E0D\u80FD\u5305\u542B . \u6216 .. \u8DEF\u5F84\u6BB5": "Select a model or enter its full directory on the server. Do not use . or .. path segments.",
  "GPU \u4E3B\u673A\u9884\u68C0\u5931\u8D25": "GPU host preflight failed.",
  "API \u521B\u5EFA\u7684 PAA run \u4E0D\u5B58\u5728": "API-created PAA run not found.",
  "\u672A\u914D\u7F6E PAA S{0}": "PAA S{0} is not configured.",
  "\u542F\u52A8 PAA S{0} \u5931\u8D25": "Could not start PAA S{0}.",
  "\u6267\u884C PAA S{0} \u64CD\u4F5C\u5931\u8D25": "PAA S{0} operation failed.",
  "\u6267\u884C PAA S3 \u5931\u8D25": "PAA S3 failed.",
  "S0 \u5DF2\u6709\u5916\u90E8\u4EA7\u7269\uFF0C\u9700\u8981\u5148\u6838\u5BF9": "S0 already has external artifacts. Check them first.",
  "S6 \u9700\u8981\u5F53\u524D\u5019\u9009": "S6 requires a current candidate.",
  "\u751F\u6210 PAA S7 \u62A5\u544A\u5931\u8D25": "Could not generate the PAA S7 report.",
  "\u5C1A\u65E0\u5DF2\u767B\u8BB0\u7684 S7 \u62A5\u544A": "No S7 report has been registered yet.",
  "\u672C\u8F6E\u5C1A\u65E0\u901A\u8FC7\u9A8C\u6536\u7684\u5BF9\u5E94\u8865\u4E01": "No matching patch has passed acceptance for this run.",
  "\u672C\u8F6E\u8FD0\u884C\u65F6\u8865\u4E01\u4E0D\u53EF\u7528": "The runtime patch is unavailable for this run.",
  "\u8FD0\u884C\u65F6\u8865\u4E01\u7F3A\u5931\u6216\u6821\u9A8C\u5931\u8D25": "The runtime patch is missing or failed verification.",
  "\u672C\u8F6E\u8865\u4E01\u7F3A\u5931\u6216\u6821\u9A8C\u5931\u8D25": "The patch for this run is missing or failed verification.",
  "\u672C\u8F6E\u8FD0\u884C\u65F6\u8865\u4E01\u6216\u767B\u8BB0\u8BC1\u636E\u672A\u901A\u8FC7\u6821\u9A8C": "The runtime patch or registration evidence for this run failed verification.",
  "\u5220\u9664 PAA \u4EFB\u52A1\u5931\u8D25": "Could not delete the PAA task.",
  "\u4EFB\u52A1\u6B63\u5728\u6392\u961F\u6216\u8FD0\u884C\uFF0C\u7ED3\u675F\u540E\u624D\u80FD\u5220\u9664\u3002": "The task is queued or running. Wait for it to finish before deleting it.",
  "\u8BF7\u6C42\u6682\u505C S5 \u5931\u8D25": "Could not request an S5 pause.",
  "\u4EFB\u52A1\u72B6\u6001\u5DF2\u53D8\u5316\uFF0C\u8BF7\u5237\u65B0\u8FDB\u5EA6": "Task status changed. Refresh progress.",
  "\u6838\u5BF9\u51BB\u7ED3\u914D\u7F6E\u548C\u5B8C\u6574\u6D4B\u91CF\u540E\u7EE7\u7EED S5\u3002": "Resume S5 after checking the frozen settings and completed measurements.",
  "\u81EA\u52A8\u63A8\u8FDB\u5668\u6B63\u5728\u9000\u51FA\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5": "The automation process is shutting down. Try again shortly.",
  "\u6B63\u5728\u5904\u7406\u4E0A\u4E00\u6B21\u64CD\u4F5C": "The previous action is still in progress.",
  "\u8BF7\u5728\u539F\u4EFB\u52A1\u5165\u53E3\u64CD\u4F5C\uFF0C\u4E0D\u80FD\u4ECE\u63A7\u5236\u53F0\u91CD\u590D\u63A8\u8FDB": "Use the original task entry point. The console cannot advance the same task again.",
  "\u4EC5\u652F\u6301\u63A7\u5236\u53F0\u521B\u5EFA\u7684\u4EFB\u52A1": "Only tasks created in the console are supported.",
  "\u4EFB\u52A1\u63A7\u5236\u5931\u8D25\uFF0C\u8BF7\u5237\u65B0\u786E\u8BA4\u5F53\u524D\u8FDB\u5EA6": "Task action failed. Refresh to check progress.",
  "\u6062\u590D\u81EA\u52A8\u63A8\u8FDB\u5931\u8D25\uFF0C\u8BF7\u786E\u8BA4\u4EFB\u52A1\u72B6\u6001": "Could not resume automation. Check the task status.",
  "\u4EFB\u52A1\u914D\u7F6E\u5DF2\u53D8\u5316\uFF0C\u5DF2\u4FDD\u7559\u65AD\u70B9": "Task settings changed. The checkpoint was saved.",
  "\u4EFB\u52A1\u5DF2\u6682\u505C\uFF0C\u8BF7\u5148\u7EE7\u7EED\u8FD0\u884C": "Resume the paused task first.",
  "\u4EFB\u52A1\u6807\u8BB0\u65E0\u6548": "Invalid task marker.",
  "\u539F\u4EFB\u52A1\u7684 GPU \u6216\u7AEF\u53E3\u6B63\u88AB\u5360\u7528\uFF0C\u5DF2\u4FDD\u7559\u65AD\u70B9": "The original GPU or port is in use. The checkpoint was saved.",
  "\u539F\u4EFB\u52A1\u7684 GPU \u6216\u7AEF\u53E3\u5DF2\u88AB\u5176\u4ED6\u4EFB\u52A1\u9884\u7559\uFF0C\u5DF2\u4FDD\u7559\u65AD\u70B9": "Another task reserved the original GPU or port. The checkpoint was saved.",
  "\u8FDB\u7A0B\u4ECD\u672A\u9000\u51FA\uFF0C\u8BF7\u91CD\u65B0\u6682\u505C": "The process is still running. Try pausing again.",
  "\u9636\u6BB5\u3001\u6267\u884C\u7A0B\u5E8F\u6216\u914D\u7F6E\u5DF2\u53D8\u5316\uFF0C\u5DF2\u4FDD\u7559\u65AD\u70B9": "The stage, executable or configuration changed. The checkpoint was saved.",
  "\u53C2\u8003\u5B9E\u9A8C\u5DF2\u53D8\u5316": "The reference experiment changed.",
  "\u5019\u9009\u5DF2\u53D8\u5316": "The candidate changed.",
  "\u5019\u9009\u4E0D\u5339\u914D": "Candidate mismatch.",
  "\u5019\u9009\u5DE5\u4F5C\u76EE\u5F55\u4E0D\u5339\u914D": "Candidate working directory mismatch.",
  "\u65AD\u70B9\u8DEF\u5F84\u65E0\u6548": "Invalid checkpoint path.",
  "\u8F6E\u6B21\u540D\u79F0\u5F02\u5E38": "Invalid round name.",
  "\u5DF2\u5B8C\u6210\u6D4B\u91CF\u7684\u6587\u4EF6\u53D1\u751F\u53D8\u5316\uFF0C\u5DF2\u505C\u6B62\u6062\u590D": "Cannot resume. Files from completed measurements changed.",
  "S3 \u6B63\u5728\u6267\u884C\u64CD\u4F5C\uFF0C\u8BF7\u7B49\u672C\u6B21\u64CD\u4F5C\u7ED3\u675F\u540E\u91CD\u8BD5": "An S3 operation is in progress. Try again when it finishes.",
  "\u6392\u961F\u72B6\u6001\u5DF2\u53D8\u5316\uFF0C\u8BF7\u5237\u65B0\u8FDB\u5EA6": "Queue status changed. Refresh progress.",
  "\u4EFB\u52A1\u6B63\u5728\u505C\u6B62": "Task stopping",
  "\u5F53\u524D\u4EFB\u52A1\u8FD8\u5728\u8FD0\u884C": "The task is still running.",
  "\u65E0\u6CD5\u8BC6\u522B\u4EFB\u52A1\u7684\u5F00\u53D1\u65B9\u5F0F": "Cannot determine the task\u2019s development mode.",
  "AI \u81EA\u4E3B\u5F00\u53D1\u4E0D\u53EF\u7528\uFF0C\u8BF7\u5728\u540C\u673A Linux \u73AF\u5883\u542F\u7528\u5F00\u53D1\u5E76\u914D\u7F6E OpenCode": "Autonomous AI development is unavailable. Enable development on the same Linux host and configure OpenCode.",
  "\u8865\u4E01\u7F16\u53F7\u4E0D\u5408\u6CD5": "Invalid patch ID.",
  "{0} \u5019\u9009\u8F93\u5165\u6821\u9A8C\u5931\u8D25": "{0}: candidate input validation failed.",
  "\u51C6\u5907\u5019\u9009\u8F93\u5165\u5931\u8D25": "Could not prepare candidate inputs.",
  "\u7B5B\u9009\u8F93\u5165\u88AB\u91CD\u5B9A\u5411": "Screening inputs were redirected.",
  "S2 \u6587\u4EF6\u6307\u7EB9\u53D8\u5316": "The S2 file fingerprint changed.",
  "\u521D\u7B5B\u6216\u8986\u76D6\u7387\u65E0\u6548": "Invalid initial screening or coverage.",
  "\u6536\u76CA\u95E8\u69DB\u65E0\u6548": "Invalid gain threshold.",
  "\u547D\u4E2D\u5360\u6BD4\u65E0\u6548": "Invalid hit rate.",
  "\u65B0\u4EFB\u52A1\u53EA\u80FD\u4F7F\u7528\u672C\u8F6E\u81EA\u4E3B\u5F00\u53D1\u7684\u8865\u4E01": "New tasks can only use patches developed autonomously during this run.",
  "S3 \u9636\u6BB5\u6216\u51BB\u7ED3\u914D\u7F6E\u5DF2\u53D8\u5316": "The S3 stage or frozen settings changed.",
  "\u5DF2\u6709\u5019\u9009\u4E0D\u7B26\u5408\u672C\u8F6E\u7684\u6A21\u578B\u3001\u7CBE\u5EA6\u3001\u5361\u6570\u6216\u6E90\u7801\u7248\u672C": "The existing candidate does not match this run\u2019s model, precision, GPU count or source version.",
  "\u56FA\u5B9A\u5019\u9009\u76EE\u5F55\u4E0D\u5B8C\u6574\uFF0C\u5DF2\u4FDD\u7559\u73B0\u573A": "The pinned candidate directory is incomplete. State was preserved.",
  "S2 \u8BC1\u636E\u6216 S3 \u521D\u7B5B\u6821\u9A8C\u5931\u8D25\uFF0C\u5DF2\u4FDD\u7559\u73B0\u573A": "S2 evidence or S3 screening failed verification. State was preserved.",
  "\u6682\u65E0\u540C\u65F6\u5339\u914D\u5F53\u524D\u914D\u7F6E\u548C\u672C\u8F6E\u70ED\u70B9\u7684\u5DF2\u9A8C\u8BC1\u8865\u4E01": "No verified patch matches both the current settings and this run\u2019s hotspots.",
  "\u81EA\u52A8\u63A8\u8FDB\u7F3A\u5C11\u53C2\u8003\u5B9E\u9A8C\u6216\u9A71\u52A8\u914D\u7F6E": "Automation requires a reference experiment and driver configuration.",
  "\u81EA\u52A8\u590D\u6838\u5DE5\u5177\u4E0D\u53EF\u7528\uFF0C\u8BF7\u914D\u7F6E PAA_OPENCODE_BIN": "Automatic review is unavailable. Configure PAA_OPENCODE_BIN.",
  "\u81EA\u52A8\u63A8\u8FDB\u6536\u5230\u65E0\u6548\u5B9E\u9A8C\u53F7": "Automation received an invalid experiment ID.",
  "\u5B9E\u9A8C {0} \u5DF2\u521B\u5EFA\uFF0C\u81EA\u52A8\u63A8\u8FDB\u542F\u52A8\u5931\u8D25": "Experiment {0} was created, but automation could not start.",
  "\u7F3A\u5C11\u53C2\u8003\u5B9E\u9A8C": "Missing reference experiment.",
  "\u5F53\u524D\u65E0\u6CD5\u6838\u5BF9\u53C2\u8003\u73AF\u5883\uFF0C\u6682\u4E0D\u80FD\u786E\u8BA4\u8865\u4E01\u662F\u5426\u5339\u914D\u3002": "Cannot check the reference environment or confirm patch compatibility right now.",
  "\u5F53\u524D\u6A21\u578B\u3001\u663E\u5361\u67B6\u6784\u548C\u6E90\u7801\u7248\u672C\u7EC4\u5408\u6682\u65E0\u5339\u914D\u7684\u8865\u4E01\u3002": "No patch matches this combination of model, GPU architecture and source version.",
  "\u5DF2\u9009 {0} \u5F20\u5361\uFF0C\u5F53\u524D\u914D\u7F6E\u7684\u5DF2\u6709\u8865\u4E01\u652F\u6301 {1} \u5F20\u5361\u3002": "GPUs selected: {0}. GPU counts supported by existing patches for this configuration: {1}.",
  // GPU and model preflight
  "\u672A\u914D\u7F6E GPU \u5B9E\u9A8C\u4E3B\u673A": "No GPU experiment host is configured.",
  "\u8BFB\u53D6 GPU \u73AF\u5883\u5931\u8D25": "Could not read the GPU environment.",
  "\u5F53\u524D\u65E0\u6CD5\u51D1\u9F50 {0} \u5F20\u7B26\u5408\u8981\u6C42\u7684\u7A7A\u95F2 GPU": "Not enough compatible GPUs are free. Required: {0}.",
  "\u5F53\u524D\u6CA1\u6709\u8FDE\u63A5\u5B9E\u9A8C\u670D\u52A1\u5668": "No experiment server is connected.",
  "\u5361\u6570 {0} \u8D85\u9650\uFF0C\u670D\u52A1\u914D\u7F6E\u4E0A\u9650\u4E3A {1} \u5F20": "Requested GPU count ({0}) exceeds the service limit of {1}.",
  "\u65E0\u6CD5\u67E5\u8BE2 NVIDIA \u8BBE\u5907\uFF0C\u8BF7\u68C0\u67E5\u5BB9\u5668\u7684 GPU \u5206\u914D\u3001\u9A71\u52A8\u548C nvidia-smi": "Cannot query NVIDIA devices. Check container GPU allocation, the driver and nvidia-smi.",
  "CUDA \u8BBE\u5907\u679A\u4E3E\u5931\u8D25\uFF0C\u65E0\u6CD5\u786E\u8BA4\u53EF\u89C1\u5361\u53F7": "CUDA could not enumerate devices. Visible GPU IDs could not be confirmed.",
  "\u65E0\u6CD5\u8BFB\u53D6 CUDA \u53EF\u89C1\u8BBE\u5907\uFF0C\u5DF2\u505C\u6B62\u9009\u5361": "GPU selection stopped. Could not read devices visible to CUDA.",
  "\u5F53\u524D\u53EA\u652F\u6301\u6574\u5361\uFF0C\u4E0D\u80FD\u5C06 MIG \u5B9E\u4F8B\u6309\u6574\u5361\u5206\u914D": "Only full GPUs are supported. MIG instances cannot be allocated as full GPUs.",
  "\u65E0\u6CD5\u8BC6\u522B NVIDIA \u8BBE\u5907\u6E05\u5355": "Cannot identify the NVIDIA device inventory.",
  "\u5BB9\u5668\u5206\u914D\u7684 GPU \u6807\u8BC6\u65E0\u6CD5\u552F\u4E00\u5BF9\u5E94\u5F53\u524D\u8BBE\u5907": "The GPU IDs assigned to the container do not uniquely identify the current devices.",
  "\u67E5\u8BE2\u65F6\u8BBE\u5907\u6E05\u5355\u53D1\u751F\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u67E5\u8BE2": "The device list changed during the query. Refresh it.",
  "\u591A\u5361\u4EFB\u52A1\u9700\u8981\u578B\u53F7\u3001\u67B6\u6784\u548C\u663E\u5B58\u5BB9\u91CF\u4E00\u81F4\u7684 GPU": "Multi-GPU tasks require GPUs with the same model, architecture and memory capacity.",
  "\u65E0\u6CD5\u786E\u8BA4 GPU \u663E\u5B58\u5BB9\u91CF\uFF0C\u8BF7\u91CD\u65B0\u67E5\u8BE2": "Cannot verify GPU memory capacity. Refresh the device list.",
  "\u65E0\u6CD5\u786E\u8BA4 GPU \u67B6\u6784\uFF0C\u8BF7\u68C0\u67E5\u9A71\u52A8\u7684 compute_cap \u67E5\u8BE2\u7ED3\u679C": "Cannot verify the GPU architecture. Check the driver\u2019s compute_cap query result.",
  "\u9009\u4E2D GPU \u4E0D\u53EF\u89C1\uFF0C\u8BF7\u68C0\u67E5\u5BB9\u5668\u5206\u914D\u7684\u8BBE\u5907": "The selected GPU is not visible. Check the devices assigned to the container.",
  "GPU \u578B\u53F7\u4E0E\u539F\u4EFB\u52A1\u4E0D\u4E00\u81F4": "The GPU model differs from the original task.",
  "GPU \u8BBE\u5907\u6216\u9A71\u52A8\u4E0E\u4EFB\u52A1\u521B\u5EFA\u65F6\u4E0D\u4E00\u81F4\uFF0C\u8BF7\u6062\u590D\u539F\u73AF\u5883\u6216\u65B0\u5EFA\u4EFB\u52A1": "The GPU or driver changed since task creation. Restore the original environment or create a new task.",
  "\u8BF7\u9009\u62E9\u5217\u8868\u4E2D\u7684\u6A21\u578B\uFF0C\u6216\u586B\u5199\u4EE5 / \u5F00\u5934\u7684\u5B8C\u6574\u6A21\u578B\u76EE\u5F55\uFF0C\u4E0D\u5141\u8BB8 . \u6216 .. \u8DEF\u5F84\u6BB5": "Select a listed model or enter a full model directory starting with /. Do not use . or .. path segments.",
  "\u6A21\u578B\u76EE\u5F55\u4E0D\u5B58\u5728\u6216\u7F3A\u5C11\u672C\u5730 config.json": "The model directory does not exist or lacks a local config.json.",
  "\u6A21\u578B\u914D\u7F6E\u683C\u5F0F\u4E0D\u6B63\u786E": "Invalid model configuration format.",
  "\u6A21\u578B\u7F3A\u5C11\u6587\u672C\u914D\u7F6E": "The model has no text configuration.",
  "\u65E0\u6CD5\u8BC6\u522B\u91CF\u5316\u914D\u7F6E": "Unrecognized quantization configuration.",
  "\u65E0\u6CD5\u4ECE\u914D\u7F6E\u8BC6\u522B\u6A21\u578B\u67B6\u6784\u6216\u7CBE\u5EA6": "Cannot determine the model architecture or precision from the configuration.",
  "\u8BF7\u586B\u5199\u6A21\u578B\u7684\u771F\u5B9E\u76EE\u5F55\uFF0C\u4E0D\u8981\u4F7F\u7528\u7B26\u53F7\u94FE\u63A5": "Enter the actual model directory, not a symbolic link.",
  "\u5206\u8BCD\u5668\u548C\u5BF9\u8BDD\u6A21\u677F\u4E0D\u80FD\u662F\u7B26\u53F7\u94FE\u63A5": "The tokenizer and chat template cannot be symbolic links.",
  "\u670D\u52A1\u5668\u672A\u627E\u5230\u8BE5\u6A21\u578B\u76EE\u5F55": "Model directory not found on the server.",
  "\u6A21\u578B\u53C2\u6570\u91CF\u8FBE\u5230\u6216\u8D85\u8FC7 2.4T": "The model has at least 2.4T parameters.",
  "\u8BCD\u8868\u65E0\u6CD5\u627F\u8F7D\u5F53\u524D\u6D4B\u8BD5\u96C6\u7684\u8BCD\u5143\u7F16\u53F7\uFF0C\u9700\u8981\u9002\u914D\u6D4B\u8BD5\u96C6": "Some test set token IDs are outside the vocabulary. Adapt the test set.",
  "\u6A21\u578B\u652F\u6301\u7684\u4E0A\u4E0B\u6587\u957F\u5EA6\u4E0D\u8DB3\uFF0C\u65E0\u6CD5\u4F7F\u7528\u5F53\u524D\u957F\u6587\u672C\u6D4B\u8BD5\u96C6": "The model\u2019s context window is too short for the current long-text test set.",
  "\u7F3A\u5C11\u672C\u5730\u5206\u8BCD\u5668": "Local tokenizer missing.",
  "\u6A21\u578B\u7F3A\u5C11\u5BF9\u8BDD\u6A21\u677F": "The model has no chat template.",
  "\u6A21\u578B\u6CE8\u610F\u529B\u5934\u6570\u4E0E\u6240\u9009 GPU \u5F20\u6570\u4E0D\u5339\u914D": "The model\u2019s attention head count is incompatible with the selected GPU count.",
  "\u539F\u59CB\u6A21\u677F\u4E0E\u6A21\u578B\u6743\u91CD\u914D\u7F6E\u4E0D\u7B26": "The original template does not match the model weight configuration.",
  "PAA \u81EA\u52A8\u8BFB\u53D6\u672C\u673A\u6A21\u578B\u914D\u7F6E {0}": "PAA automatically read the local model configuration: {0}",
  "\u6A21\u578B\u3001\u7CBE\u5EA6\u6216\u542F\u52A8\u8DEF\u5F84\u4E0E\u51BB\u7ED3\u914D\u7F6E\u4E0D\u4E00\u81F4": "The model, precision or launch path differs from the frozen configuration.",
  "\u6743\u91CD\u7D22\u5F15\u4E0D\u80FD\u662F\u7B26\u53F7\u94FE\u63A5": "The weight index cannot be a symbolic link.",
  "\u6743\u91CD\u7D22\u5F15\u7F3A\u5C11 weight_map": "The weight index is missing weight_map.",
  "\u6743\u91CD\u7D22\u5F15\u542B\u65E0\u6548\u5206\u7247\u540D\u79F0": "The weight index contains an invalid shard name.",
  "\u6A21\u578B\u7F3A\u5C11\u6743\u91CD\u5206\u7247\uFF1A{0}": "Missing model weight shards: {0}",
  "\u5206\u7247\u5934\u4E0D\u5B8C\u6574\uFF1A{0}": "Incomplete shard header: {0}",
  "\u6743\u91CD\u5206\u7247\u4E0E\u7D22\u5F15\u6216\u5927\u5C0F\u4E0D\u7B26\uFF1A{0}": "Weight shard index or size mismatch: {0}",
  "\u81F3\u5C11\u9009\u62E9 1 \u5F20 GPU\uFF0C\u4E14\u5361\u53F7\u4E0D\u80FD\u91CD\u590D": "Select at least one GPU. GPU IDs must be unique.",
  "\u786C\u4EF6\u6E05\u5355\u4E0E\u5206\u914D\u5361\u6570\u4E0D\u4E00\u81F4": "The hardware inventory does not match the allocated GPU count.",
  "\u542F\u52A8\u914D\u7F6E\u4E2D\u7684\u663E\u5B58\u6BD4\u4F8B\u65E0\u6548": "Invalid GPU memory fraction in the launch settings.",
  "\u65E0\u6CD5\u786E\u8BA4 GPU \u7A7A\u95F2\u663E\u5B58\uFF0C\u8BF7\u91CD\u65B0\u67E5\u8BE2": "Cannot verify free GPU memory. Refresh the device list.",
  "\u663E\u5B58\u4E0D\u8DB3\u3002\u6743\u91CD\u7EA6 {0} GiB\uFF0C\u9009 {1} \u5F20\u5361\uFF0C\u6309\u5F53\u524D {2}% \u7684\u663E\u5B58\u6BD4\u4F8B\u4F30\u7B97\uFF0C\u6BCF\u5F20\u9700\u8981\u8D85\u8FC7 {3} GiB \u7A7A\u95F2\u663E\u5B58\u3002\u76EE\u524D\u6700\u591A\u6709 {4} \u5F20\u7B26\u5408\u8981\u6C42\uFF0C\u8BF7\u91CA\u653E\u663E\u5B58\u6216\u589E\u52A0\u5361\u6570": "Insufficient GPU memory. With about {0} GiB of weights, {1} GPUs and a {2}% memory fraction, each GPU needs over {3} GiB free. At most {4} GPUs qualify. Free memory or select more GPUs.",
  "\u51BB\u7ED3\u5361\u53F7\u4E0E\u5F20\u91CF\u5E76\u884C\u6570\u4E0D\u4E00\u81F4": "The frozen GPU IDs do not match the tensor parallelism setting.",
  "\u9009\u4E2D\u7684 GPU \u5DF2\u88AB\u4FDD\u7559": "The selected GPU is reserved.",
  "GPU \u5BF9\u5E94\u7684\u670D\u52A1\u7AEF\u53E3\u8D85\u51FA\u6709\u6548\u8303\u56F4": "The service port for this GPU is out of range.",
  "GPU \u5361\u6570\u5FC5\u987B\u662F\u5927\u4E8E 0 \u7684\u6574\u6570": "GPU count must be a positive integer.",
  "\u5F53\u524D\u53EF\u89C1 {0} \u5F20 GPU\uFF0C\u6CA1\u6709\u53EF\u5206\u914D\u7684\u8BBE\u5907\uFF0C\u8BF7\u68C0\u67E5\u4FDD\u7559\u5361\u3001GPU \u67B6\u6784\u548C\u663E\u5B58\u4FE1\u606F": "Visible GPUs: {0}. None can be allocated. Check reservations, GPU architecture and memory details.",
  "\u540C\u578B\u53F7\u3001\u540C\u67B6\u6784\u3001\u540C\u663E\u5B58\u7684\u53EF\u5206\u914D GPU \u6700\u591A {0} \u5F20\uFF0C\u4E0D\u80FD\u9009\u62E9 {1} \u5F20": "At most {0} GPUs with matching model, architecture and memory are available. Cannot select {1}.",
  "\u9700\u8981 {0} \u5F20\u914D\u7F6E\u4E00\u81F4\u7684\u7A7A\u95F2\u5361\uFF0C\u5F53\u524D\u6700\u591A\u53EF\u7528 {1} \u5F20": "Matching idle GPUs required: {0}. Currently available: {1} at most.",
  // S0–S7 actions, review gates and runner status
  "\u5F00\u59CB S0 \u51BB\u7ED3\u534F\u8BAE": "Start S0 protocol freeze",
  "\u767B\u8BB0 S0 \u5B8C\u6210": "Mark S0 complete",
  "\u767B\u8BB0 S1 \u5B8C\u6210": "Mark S1 complete",
  "\u767B\u8BB0 S2 \u5B8C\u6210": "Mark S2 complete",
  "\u767B\u8BB0 S3 \u4EA7\u7269": "Register S3 artifacts",
  "\u8FDB\u5165 S4 \u5B9E\u73B0\u5019\u9009": "Proceed to S4 candidate implementation",
  "\u786E\u8BA4 S5 \u673A\u5236\u8BC1\u636E": "Confirm S5 mechanism evidence",
  "\u767B\u8BB0 S5 \u5B8C\u6210": "Mark S5 complete",
  "\u7EE7\u7EED\u5DF2\u6682\u505C\u7684 S5": "Resume S5",
  "\u6838\u5BF9\u8BC1\u636E\u540E\u7EED\u8DD1 S5": "Check evidence and resume S5",
  "S3 \u5019\u9009\u9009\u62E9\u9700\u8981\u4EBA\u5DE5\u5224\u65AD\uFF1A\u8BF7\u590D\u6838 S3/api-screening/ \u540E\u628Acandidates.md\u3001kb-lookup.json\u3001methods.json\u3001closed.json \u5199\u5165 S3/": "S3 candidate selection requires manual review. Check S3/api-screening/, then write candidates.md, kb-lookup.json, methods.json and closed.json to S3/.",
  "\u57FA\u7EBF\u9700\u8981\u91CD\u65B0\u914D\u7F6E\uFF0CAPI \u4E0D\u81EA\u52A8\u6539\u52A8\u51BB\u7ED3\u7AD9\u70B9": "Reconfigure the baseline. The API will not change the frozen environment automatically.",
  "PAA \u8981\u6C42 {0}\uFF0C\u4F46\u9A71\u52A8\u5668\u6CA1\u6709\u5BF9\u5E94\u7684\u5904\u7406\u6B65\u9AA4": "PAA requires {0}, but the driver has no matching step.",
  "PAA \u72B6\u6001 needs_human\uFF0C\u4F46 required_action \u4E3A\u7A7A\uFF08next_stage={0}\uFF09\uFF1B\u65E0\u6CD5\u5224\u65AD\u8BE5\u63A8\u8FDB\u54EA\u4E00\u6B65": "PAA status is needs_human, but required_action is empty (next_stage={0}). Cannot determine the next step.",
  "S0 \u5C1A\u672A\u5F00\u59CB\uFF0C\u9700\u8981\u786E\u8BA4\u51BB\u7ED3\u534F\u8BAE\u53EF\u4EE5\u8FD0\u884C\u3002": "S0 has not started. Confirm that the frozen protocol can run.",
  "S0 \u5192\u70DF\u5DF2\u5B8C\u6210\uFF0C\u9700\u8981\u786E\u8BA4\u57FA\u7EBF\u670D\u52A1\u53EF\u7528\u5E76\u767B\u8BB0 S0\u3002": "S0 smoke test complete. Confirm that the baseline service is available and register S0.",
  "S1 A/A \u5DF2\u6D4B\u5B8C\uFF0C\u9700\u8981\u786E\u8BA4\u566A\u58F0\u5728\u95E8\u69DB\u5185\u5E76\u63A5\u53D7\u57FA\u7EBF\u3002": "S1 A/A testing is complete. Confirm that noise is within the threshold and accept the baseline.",
  "\u57FA\u7EBF\u590D\u6838\u5DF2\u901A\u8FC7\uFF0C\u9700\u8981\u767B\u8BB0 S1 \u5B8C\u6210\u3002": "Baseline review passed. Mark S1 complete.",
  "S2 \u5256\u6790\u8BC1\u636E\u5DF2\u5C31\u7EEA\uFF0C\u9700\u8981\u767B\u8BB0 S2 \u5B8C\u6210\u3002": "S2 profiling evidence is ready. Mark S2 complete.",
  "S3 \u5019\u9009\u9700\u8981\u4EBA\u5DE5\u590D\u6838\u3002": "S3 candidates require manual review.",
  "S3 \u590D\u6838\u6587\u4EF6\u5DF2\u9F50\uFF0C\u9700\u8981\u767B\u8BB0 S3 \u4EA7\u7269\u3002": "All S3 review files are ready. Register the S3 artifacts.",
  "S3 \u5DF2\u5B8C\u6210\uFF0C\u9700\u8981\u786E\u8BA4\u8FDB\u5165 S4 \u5B9E\u73B0\u5019\u9009\u3002": "S3 is complete. Confirm proceeding to S4 to implement the candidate.",
  "S5 \u6027\u80FD\u5DF2\u901A\u8FC7\uFF0C\u9700\u8981\u786E\u8BA4\u673A\u5236\u8BC1\u636E\u3002": "S5 performance checks passed. Confirm the mechanism evidence.",
  "S5 \u9700\u8981\u786E\u8BA4\u673A\u5236\u8BC1\u636E\u3002": "Confirm the S5 mechanism evidence.",
  "S5 \u5DF2\u901A\u8FC7\uFF0C\u9700\u8981\u767B\u8BB0\u5B8C\u6210\u3002": "S5 passed. Mark it complete.",
  "S5 \u4E2D\u9014\u505C\u4E0B\uFF0C\u9700\u8981\u786E\u8BA4\u662F\u5426\u7EE7\u7EED\u3002": "S5 was interrupted. Confirm whether to resume.",
  "\u57FA\u7EBF\u9700\u8981\u91CD\u65B0\u914D\u7F6E\u3002": "Reconfigure the baseline.",
  "\u9700\u8981\u4EBA\u5DE5\u786E\u8BA4\uFF1A{0}\u3002": "Manual confirmation required: {t0}.",
  "{0} \u9636\u6BB5\u505C\u5728\u4EBA\u5DE5\u6B65\u9AA4\uFF08{1}\uFF09\uFF0C\u9700\u8981\u786E\u8BA4\u540E\u7EE7\u7EED\u3002": "{0} paused for manual action ({t1}). Confirm to continue.",
  "\u6D41\u7A0B\u4E2D\u505C\u5728\u4EBA\u5DE5\u6B65\u9AA4\uFF08{0}\uFF09\uFF0C\u9700\u8981\u786E\u8BA4\u540E\u7EE7\u7EED\u3002": "Paused for manual action ({t0}). Confirm to continue.",
  "\u672A\u547D\u540D": "Unnamed",
  "\u672A\u914D\u7F6E PAA_{0}": "PAA_{0} is not configured.",
  "\u767B\u8BB0 S{0} \u5931\u8D25": "Could not register S{0}.",
  "S1 \u590D\u6838\u7F3A\u5C11 aa_sha256": "S1 review requires aa_sha256.",
  "S1 \u590D\u6838\u5931\u8D25": "S1 review failed.",
  "S3 \u590D\u6838\u5931\u8D25": "S3 review failed.",
  "S4 \u542F\u52A8\u7F3A\u5C11\u5019\u9009 ID": "A candidate ID is required to start S4.",
  "S5 \u76EE\u6807\u7B97\u5B50\u6838\u9A8C\u5931\u8D25": "S5 target operator verification failed.",
  "S5 \u590D\u6838\u5931\u8D25": "S5 review failed.",
  "S6 \u542F\u52A8\u7F3A\u5C11\u5019\u9009 ID": "A candidate ID is required to start S6.",
  "S5 \u767B\u8BB0\u7F3A\u5C11\u5F53\u524D\u5019\u9009": "S5 registration requires a current candidate.",
  "\u672A\u77E5\u9636\u6BB5 {0}": "Unknown stage: {0}",
  "PAA {0} \u5DF2\u5931\u8D25\uFF08\u6B65\u9AA4\uFF1A{1}\uFF09\uFF0C\u5DF2\u505C\u6B62\u63A8\u8FDB": "PAA {t0} failed (step: {t1}). Automation stopped.",
  "\u5F53\u524D\u9636\u6BB5": "Current stage",
  "\u672A\u63D0\u4F9B": "Not provided",
  "AI \u6B63\u5728\u7814\u7A76\u672C\u8F6E\u4F18\u5316\u65B9\u6848": "AI is exploring optimizations for this run.",
  "\u6B63\u5728\u5904\u7406\u5DF2\u6279\u51C6\u7684\u64CD\u4F5C": "Processing the approved action.",
  "\u8D85\u8FC7\u9884\u7B97 {0} \u5206\u949F\uFF0C\u5DF2\u505C\u6B62\u63A8\u8FDB": "Automation stopped after exceeding the {0}-minute budget.",
  "\u627E\u4E0D\u5230 OpenCode\uFF0CAI \u81EA\u4E3B\u7814\u7A76\u5DF2\u6682\u505C\uFF0C\u8BF7\u914D\u7F6E PAA_OPENCODE_BIN": "AI research paused because OpenCode was not found. Configure PAA_OPENCODE_BIN.",
  "\u6D41\u7A0B\u505C\u6EDE\uFF1A{0}": "Workflow stalled: {t0}",
  "PAA \u72B6\u6001 {0}\uFF0Cnext_stage={1}\uFF0C\u65E0\u53EF\u63A8\u8FDB\u9636\u6BB5\uFF08\u5DF2\u5B8C\u6210 {2}\uFF09": "PAA status {0}, next_stage={1}. No stage can advance (completed: {2}).",
  "PAA \u62D2\u7EDD\u63A8\u8FDB {0}\uFF1A{1}": "PAA declined to advance {0}: {t1}",
  "\u6267\u884C\u5F02\u5E38: {0}: {1}": "Execution error: {0}: {t1}",
  "\u8D28\u91CF\u7EDF\u8BA1\u975E\u52A3\u901A\u8FC7": "Quality non-inferiority passed",
  "\u8D28\u91CF\u975E\u52A3\u672A\u901A\u8FC7": "Quality non-inferiority failed",
  "S0 \u5DF2\u51BB\u7ED3\u7684\u9009\u62E9\u53D1\u751F\u53D8\u5316": "The selections frozen in S0 changed.",
  "\u539F\u5B9A GPU \u6216\u7AEF\u53E3\u5DF2\u88AB\u5176\u4ED6\u4EFB\u52A1\u9884\u7559\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5": "Another task reserved the original GPU or port. Try again later.",
  "\u51BB\u7ED3\u914D\u7F6E\u5DF2\u53D8\u5316": "The frozen settings changed.",
  "\u57FA\u7EBF\u566A\u58F0\u672A\u901A\u8FC7\u51BB\u7ED3\u95E8\u69DB": "Baseline noise exceeds the frozen threshold.",
  "\u6027\u80FD\u8F6E\u6570\u914D\u7F6E\u65E0\u6548": "Invalid performance round count.",
  "\u6D4B\u91CF\u8F6E\u6B21\u548C\u51BB\u7ED3\u8BA1\u5212\u4E0D\u4E00\u81F4": "Measurement rounds do not match the frozen plan.",
  "\u7F3A\u5C11 P1 \u6216 P2 \u6027\u80FD\u7ED3\u679C": "Missing P1 or P2 performance results.",
  "{0} \u6D4B\u91CF\u8F6E\u6B21\u4E0D\u8DB3\u6216\u5B58\u5728\u8BF7\u6C42\u9519\u8BEF": "{0}: too few measurement rounds or request errors.",
  "{0} \u7684 {1} \u4E0E\u5B8C\u6210\u8BB0\u5F55\u4E0D\u7B26": "{0}: {1} does not match the completion record.",
  "\u8D28\u91CF\u6D4B\u8BD5\u8F6E\u6570\u6216\u9898\u6570\u4E0E\u51BB\u7ED3\u8BA1\u5212\u4E0D\u7B26": "The number of quality rounds or questions differs from the frozen plan.",
  "{0} \u9898\u76EE\u4E0D\u5B8C\u6574\u6216\u987A\u5E8F\u53D8\u5316": "{0}: questions are incomplete or out of order.",
  "{0} \u5B58\u5728\u8BF7\u6C42\u9519\u8BEF\u6216\u7F3A\u5C11\u7B54\u9898\u7ED3\u679C": "{0}: request errors or missing responses.",
  "{0} \u9010\u9898\u7ED3\u679C\u4E0E\u8D28\u91CF\u6C47\u603B\u4E0D\u7B26": "{0}: per-question results do not match the quality summary.",
  "S1 \u590D\u6838\u672A\u901A\u8FC7\uFF1A{0}": "S1 review failed: {t0}",
  "{0} \u7F3A\u5C11\u9636\u6BB5\u8BC1\u636E": "{0}: stage evidence is missing.",
  "\u5256\u6790\u8986\u76D6\u7387\u672A\u901A\u8FC7": "Profiling coverage check failed.",
  "\u6A21\u578B\u8C03\u7528\u672A\u6B63\u5E38\u5B8C\u6210": "The model request did not complete normally.",
  "\u6A21\u578B\u56DE\u6267\u7F3A\u5C11\u6709\u6548\u7684 PASS/HOLD \u51B3\u5B9A": "The model response lacks a valid PASS/HOLD decision.",
  "DeepSeek \u6682\u505C\u590D\u6838\uFF1A{0}": "DeepSeek paused the review: {0}",
  "DeepSeek \u590D\u6838\u5931\u8D25\uFF1A{0}": "DeepSeek review failed: {0}",
  // S3 screening, research and on-demand capture
  "\u6682\u65E0\u9002\u914D\u5F53\u524D\u67B6\u6784\u3001\u7CBE\u5EA6\u3001\u5361\u6570\u548C\u6E90\u7801\u7248\u672C\u7684\u8865\u4E01": "No patch matches the current architecture, precision, GPU count and source version.",
  "\u5F53\u524D GPU \u67B6\u6784\u4E3A {0}\uFF0C\u6682\u65F6\u6CA1\u6709\u9002\u914D\u8BE5\u67B6\u6784\u7684\u8865\u4E01": "No patch is available for the current GPU architecture ({0}).",
  "\u5916\u90E8\u77E5\u8BC6\u5E93\u67E5\u8BE2\u5931\u8D25\uFF0C\u8BF7\u6838\u5BF9\u516C\u5F00\u76EE\u5F55\u548C\u67E5\u8BE2\u811A\u672C": "External knowledge search failed. Check the public directory and query script.",
  "\u672C\u8F6E\u987B\u7531 AI \u5F00\u53D1\u3001\u590D\u6838\u548C\u72EC\u7ACB\u6D4B\u8BD5\u540E\u767B\u8BB0": "AI development, review and independent testing are required before registration for this run.",
  "\u4EFB\u52A1\u5DF2\u505C\u6B62\u6216\u4E0E\u5F53\u524D\u5B9E\u9A8C\u4E0D\u5339\u914D": "The task stopped or does not match the current experiment.",
  "\u4EFB\u52A1\u6682\u505C\u3001\u5DF2\u5220\u9664\u6216\u4ECD\u6709\u9636\u6BB5\u8FDB\u7A0B\uFF0C\u4FDD\u7559\u8349\u7A3F": "The task is paused, deleted or still running a stage. The draft was saved.",
  "S3 \u72B6\u6001\u5DF2\u53D8\u5316": "S3 status changed.",
  "\u7B5B\u9009\u76EE\u5F55\u4E0D\u53EF\u91CD\u5B9A\u5411": "The screening directory cannot be redirected.",
  "\u7AD9\u70B9\u6216 S2 \u539F\u59CB\u6570\u636E\u5DF2\u53D8\u5316": "The environment or raw S2 data changed.",
  "S2 \u8BC1\u636E\u4E0D\u8DB3\u6216\u521D\u7B5B\u5DF2\u8FC7\u671F": "S2 evidence is insufficient or the initial screening expired.",
  "\u6A21\u578B\u914D\u7F6E\u5DF2\u53D8\u5316": "The model configuration changed.",
  "\u539F\u7248\u6E90\u7801\u5DE5\u4F5C\u6811\u6216\u63D0\u4EA4\u53D1\u751F\u53D8\u5316": "The original source working tree or commit changed.",
  "\u672A\u627E\u5230\u53EF\u6838\u9A8C\u7684\u6846\u67B6\u6E90\u7801": "No verifiable framework source code was found.",
  "AI \u8FDE\u7EED {0} \u5206\u949F\u672A\u68C0\u6D4B\u5230\u65B0\u8FDB\u5C55\uFF0C\u5DF2\u6682\u505C\u5E76\u4FDD\u7559\u8349\u7A3F": "Paused after {0} minutes without AI progress. The draft was saved.",
  "\u5F00\u53D1 Agent \u672A\u6B63\u5E38\u9000\u51FA\uFF0C\u9000\u51FA\u7801 {0}": "The development agent exited abnormally with code {0}.",
  "OpenCode \u5F00\u53D1\u4F1A\u8BDD\u672A\u6B63\u5E38\u5B8C\u6210\uFF0C\u672A\u63D0\u4EA4\u4EFB\u4F55\u5019\u9009": "The OpenCode development session did not finish normally. No candidate was submitted.",
  "\u6CA1\u6709\u6210\u529F\u8BFB\u5199\u6587\u4EF6\u7684\u5DE5\u5177\u8BB0\u5F55": "No successful file reads or writes were recorded.",
  "\u672A\u5728\u5199\u5165\u524D\u8BFB\u53D6\u672C\u8F6E\u8865\u91C7\u8D44\u6599": "This run\u2019s capture data was not read before writing.",
  "\u672A\u5728\u5199\u5165\u524D\u8BFB\u53D6\u6309\u9700\u8865\u91C7\u7ED3\u679C": "On-demand capture results were not read before writing.",
  "\u672A\u5728\u5199\u5165\u524D\u8BFB\u53D6\u672C\u8F6E\u77E5\u8BC6\u5E93\u548C\u4F18\u5148\u6750\u6599": "The knowledge base and priority material for this run were not read before writing.",
  "\u5F00\u53D1\u671F\u95F4\u8F93\u5165\u53D1\u751F\u53D8\u5316\uFF0C\u62D2\u7EDD\u53D1\u5E03": "Publication denied. Inputs changed during development.",
  "\u5F15\u7528\u7684\u6E90\u7801\u5185\u5BB9\u5DF2\u53D8\u5316": "The referenced source code changed.",
  "\u5019\u9009\u4E0D\u80FD\u8986\u76D6\u6216\u91CD\u5B9A\u5411": "Candidates cannot be overwritten or redirected.",
  "\u4EC5\u652F\u6301 API \u5B9E\u9A8C": "Only API experiments are supported.",
  "\u5F00\u53D1\u76EE\u5F55\u4E0D\u5B58\u5728\u6216\u5DF2\u88AB\u91CD\u5B9A\u5411": "The development directory is missing or redirected.",
  "\u5DF2\u6709 Agent \u6B63\u5728\u5F00\u53D1\u8BE5\u4EFB\u52A1": "An agent is already working on this task.",
  "\u5F00\u53D1\u5DF2\u4E2D\u65AD\uFF0C\u4FDD\u7559\u5DF2\u6709\u8349\u7A3F": "Development interrupted. Existing drafts were saved.",
  "\u5F00\u53D1\u505C\u6B62\uFF0C\u4FDD\u7559\u73B0\u573A\u3002{0}": "Development stopped. State was preserved. {t0}",
  "\u6309\u9700\u8865\u91C7\u8BF7\u6C42\u6587\u4EF6\u65E0\u6548": "Invalid on-demand capture request file.",
  "\u7533\u8BF7\u8865\u91C7\u65F6\u4E0D\u80FD\u540C\u65F6\u63D0\u4EA4\u65B0\u8349\u7A3F\u6216\u6682\u505C": "Do not submit a new draft or pause while requesting additional capture.",
  "\u7533\u8BF7\u8865\u91C7\u65F6\u5B9E\u9A8C\u8F93\u5165\u5DF2\u53D8\u5316": "Experiment inputs changed during the capture request.",
  "\u8FDE\u7EED\u7533\u8BF7\u5DF2\u63D0\u4F9B\u7684\u8865\u91C7\u6570\u636E\uFF0C\u5DF2\u6682\u505C\uFF0C\u672A\u91CD\u590D\u5360\u5361": "Paused after repeated requests for data already captured. The GPU was not used again.",
  "\u8865\u91C7\u540E\u5B9E\u9A8C\u8F93\u5165\u5DF2\u53D8\u5316": "Experiment inputs changed after capture.",
  "\u5DF2\u63D0\u4F9B\u8865\u91C7\u7ED3\u679C\uFF0C\u7EE7\u7EED\u672C\u8F6E\u5F00\u53D1": "Capture results are available. Continuing development.",
  "\u5DF2\u6709\u5019\u9009\uFF0C\u5148\u590D\u6838\u73B0\u6709\u6750\u6599": "A candidate already exists. Review the existing material first.",
  "\u5DF2\u6709\u8349\u7A3F\u4E0E\u5F53\u524D\u5F00\u53D1\u8BB0\u5F55\u4E0D\u4E00\u81F4": "The existing draft does not match the current development record.",
  "\u8FBE\u5230\u81EA\u4E3B\u5F00\u53D1\u5C1D\u8BD5\u4E0A\u9650\uFF0C\u4FDD\u7559\u539F\u7248": "Autonomous development attempt limit reached. The original version was retained.",
  "\u81EA\u4E3B\u7814\u7A76\u4E0D\u63A5\u53D7\u79FB\u690D\u6216\u590D\u7528\u5DF2\u6709\u8865\u4E01": "Autonomous research cannot port or reuse existing patches.",
  "\u5F00\u53D1\u6B21\u6570\u8BB0\u5F55\u4E0D\u4E00\u81F4": "Development attempt counts do not match.",
  "\u5F53\u524D\u4EFB\u52A1\u5DF2\u53D8\u5316": "The current task changed.",
  "\u65E0\u53EF\u9760\u5019\u9009\u3002{0}": "No reliable candidate. {0}",
  "\u8FBE\u5230\u8349\u7A3F\u4FEE\u590D\u4E0A\u9650\u3002{0}": "Draft repair limit reached. {t0}",
  "\u5019\u9009\u5DF2\u590D\u6838\uFF0C\u7B49\u5F85 S4 \u5B9E\u6D4B": "Candidate reviewed. Awaiting S4 testing.",
  "\u81EA\u52A8\u8865\u91C7\u9700\u8981\u4F7F\u7528\u672C\u9879\u76EE\u7684\u5B9E\u9A8C\u9A71\u52A8": "Automatic capture requires this project\u2019s experiment driver.",
  "\u539F\u7248\u56DE\u653E\u6838\u5BF9 S2 \u884C {0}": "Replaying the original version to check S2 rows {0}.",
  "\u8865\u91C7\u65E5\u5FD7\u4E0D\u53EF\u91CD\u5B9A\u5411": "The capture log cannot be redirected.",
  "\u539F\u7248\u8865\u91C7\u672A\u5B8C\u6210\uFF0C\u4FDD\u7559\u73B0\u573A\u3002{0}": "Capture on the original version did not finish. State was preserved. {t0}",
  "\u8BF7\u67E5\u770B capture.log": "Check capture.log.",
  "\u8865\u91C7\u8DEF\u5F84\u4E0D\u53EF\u91CD\u5B9A\u5411": "Capture paths cannot be redirected.",
  "\u8865\u91C7\u539F\u59CB\u8D44\u6599\u7F3A\u5931\uFF0C\u4E0D\u80FD\u91CD\u590D\u5360\u5361": "Raw capture data is missing. The GPU cannot be allocated again.",
  "\u8865\u91C7\u672A\u751F\u6210\u62A5\u544A\uFF0C\u4FDD\u7559\u73B0\u573A": "Capture produced no report. State was preserved.",
  "\u672C\u8F6E\u8865\u91C7\u6458\u8981\u4E0E\u539F\u59CB\u8D44\u6599\u4E0D\u4E00\u81F4": "This run\u2019s capture summary does not match the raw data.",
  "\u8865\u91C7\u6458\u8981\u4E0D\u53EF\u91CD\u5B9A\u5411": "The capture summary cannot be redirected.",
  "\u6309\u9700\u8865\u91C7\u8DEF\u5F84\u4E0D\u53EF\u91CD\u5B9A\u5411": "On-demand capture paths cannot be redirected.",
  "\u6309\u9700\u8865\u91C7\u672A\u5B8C\u6210\u6216\u6458\u8981\u4E22\u5931\uFF0C\u4FDD\u7559\u73B0\u573A": "On-demand capture is incomplete or its summary is missing. State was preserved.",
  "\u6309\u9700\u8865\u91C7\u6709\u672A\u5B8C\u6210\u7684\u8BB0\u5F55\uFF0C\u4FDD\u7559\u73B0\u573A": "Some on-demand capture records are incomplete. State was preserved.",
  "\u6309\u9700\u8865\u91C7\u7F3A\u5C11\u539F\u59CB\u8BB0\u5F55": "Raw on-demand capture records are missing.",
  "\u6309\u9700\u8865\u91C7\u539F\u59CB\u8BB0\u5F55\u5DF2\u53D8\u5316": "Raw on-demand capture records changed.",
  "\u6309\u9700\u8865\u91C7\u6458\u8981\u4E0D\u4E00\u81F4": "On-demand capture summaries do not match.",
  "\u672C\u5B9E\u9A8C\u672A\u6388\u6743\u6309\u9700\u8865\u91C7\u6216\u4E0D\u662F\u5355\u5361\u4EFB\u52A1": "On-demand capture is not authorized or the experiment uses more than one GPU.",
  "\u8BF7\u6309\u8865\u91C7\u683C\u5F0F\u586B\u5199\u65B9\u5F0F\u3001\u70ED\u70B9\u884C\u53F7\u548C\u539F\u56E0": "Specify the capture mode, hotspot row numbers and reason in the required format.",
  "\u539F\u59CB\u8FFD\u8E2A\u8DEF\u5F84\u4E0D\u53EF\u91CD\u5B9A\u5411": "The original trace path cannot be redirected.",
  "\u590D\u7528 S2 \u884C {0} \u7684\u8865\u91C7\u7ED3\u679C": "Reusing capture results for S2 rows {0}.",
  "\u8865\u91C7\u76EE\u5F55\u5DF2\u5B58\u5728\uFF0C\u4FDD\u7559\u539F\u59CB\u8BB0\u5F55": "The capture directory already exists. Original records were preserved.",
  "\u6838\u5BF9 S2 \u884C {0}\u3002{1}": "Checking S2 rows {0}. {1}",
  "\u5206\u6790\u539F S2 \u8FFD\u8E2A\u7B2C {0} \u884C": "Analyzing rows {0} in the original S2 trace.",
  "\u6309\u9700\u8865\u91C7\u672A\u5B8C\u6210\uFF0C\u4FDD\u7559\u73B0\u573A": "On-demand capture did not finish. State was preserved.",
  "\u6309\u9700\u8865\u91C7\u5B8C\u6210\u8BB0\u5F55\u4E0D\u4E00\u81F4": "On-demand capture completion records do not match.",
  "\u8865\u91C7\u62A5\u544A\u4E0E\u672C\u8F6E\u8BF7\u6C42\u4E0D\u7B26": "The capture report does not match this run\u2019s request.",
  "LT_SMALL_DENSE \u7F3A\u5C11\u53EF\u6838\u5BF9\u7684\u6743\u91CD\u7D22\u5F15": "LT_SMALL_DENSE has no verifiable weight index.",
  "LT_SMALL_DENSE \u6743\u91CD\u5206\u7247\u8DEF\u5F84\u5F02\u5E38": "Invalid LT_SMALL_DENSE weight shard path.",
  "LT_SMALL_DENSE \u6743\u91CD\u5934\u957F\u5EA6\u5F02\u5E38": "Invalid LT_SMALL_DENSE weight header length.",
  "LT_SMALL_DENSE \u6743\u91CD\u4E0E\u5019\u9009\u4E0D\u7B26\uFF1A{0}": "LT_SMALL_DENSE weights do not match the candidate: {0}",
  "LT_SMALL_DENSE \u6743\u91CD\u7F3A\u5C11\u5BF9\u5E94\u7684\u6295\u5F71\u5C42": "LT_SMALL_DENSE weights lack the corresponding projection layer.",
  "LT_SMALL_DENSE \u5019\u9009\u6E05\u5355\u3001\u6E90\u7801\u6216\u5B9E\u73B0\u8BC1\u636E\u4E0E\u56FA\u5B9A\u5305\u4E0D\u4E00\u81F4": "The LT_SMALL_DENSE candidate manifest, source or implementation evidence differs from the pinned package.",
  "LT_SMALL_DENSE \u9700\u8981\u5E26\u6279\u6B21\u6807\u8BB0\u7684 S2 \u8BB0\u5F55": "LT_SMALL_DENSE requires S2 records with batch markers.",
  "LT_SMALL_DENSE \u7F3A\u5C11 S2 \u6279\u91CF\u6216\u8BA1\u65F6\u5B57\u6BB5\uFF0C\u884C\u53F7 {0}": "LT_SMALL_DENSE: S2 row {0} lacks batch size or timing fields.",
  "LT_SMALL_DENSE \u7684 S2 \u8BA1\u65F6\u4E0D\u4E00\u81F4\uFF0C\u884C\u53F7 {0}": "LT_SMALL_DENSE: inconsistent timing in S2 row {0}.",
  "LT \u8865\u91C7\u672A\u5B8C\u6210\u6216\u76EE\u5F55\u5F02\u5E38\uFF0C\u4FDD\u7559\u73B0\u573A": "LT capture is incomplete or the directory is invalid. State was preserved.",
  "LT \u8865\u91C7\u62A5\u544A\u4E0D\u53EF\u91CD\u5B9A\u5411": "The LT capture report cannot be redirected.",
  "LT \u8865\u91C7\u62A5\u544A\u6307\u7EB9\u53D8\u5316": "The LT capture report fingerprint changed.",
  "\u81EA\u4E3B\u7814\u7A76\u8865\u91C7\u7F3A\u5C11\u5339\u914D\u7684\u7B7E\u540D\u8868\u6216\u5B8C\u6574\u56DE\u653E": "Research capture lacks a matching signature table or complete replay.",
  "LT \u8865\u91C7\u4E0E\u672C\u8F6E\u51BB\u7ED3\u8F93\u5165\u6216\u91C7\u6837\u7A97\u53E3\u4E0D\u4E00\u81F4": "LT capture does not match this run\u2019s frozen inputs or sampling window.",
  "LT \u8865\u91C7\u7F3A\u5C11\u539F\u59CB\u8D44\u6599": "Raw LT capture data is missing.",
  "LT \u8865\u91C7\u6587\u4EF6\u8DEF\u5F84\u5F02\u5E38": "Invalid LT capture file path.",
  "LT \u8865\u91C7\u539F\u59CB\u8D44\u6599\u6307\u7EB9\u53D8\u5316": "The raw LT capture data fingerprint changed.",
  "\u81EA\u4E3B\u7814\u7A76\u8865\u91C7\u7F3A\u5C11\u672C\u6B21\u542F\u52A8\u6388\u6743\u8BB0\u5F55": "Research capture lacks the authorization record for this launch.",
  "LT \u8865\u91C7\u8BA1\u65F6\u4E0D\u4E00\u81F4": "Inconsistent LT capture timing.",
  "LT \u8865\u91C7\u5C42\u3001\u7B7E\u540D\u6216\u5F62\u72B6\u4E0D\u7B26\u5408\u672C\u8F6E\u5019\u9009": "LT capture layers, signatures or shapes do not match this run\u2019s candidate.",
  "\u7F3A\u5C11\u6709\u6307\u7EB9\u7684\u8865\u91C7\u56DE\u653E\u8BB0\u5F55": "No fingerprinted capture replay record is available.",
  "LT \u8865\u91C7\u56DE\u653E\u7684\u51BB\u7ED3\u8BF7\u6C42\u5DF2\u53D8\u5316": "The frozen LT capture replay request changed.",
  "LT \u8865\u91C7\u56DE\u653E\u4E0D\u5B8C\u6574\u6216\u4E0E\u51BB\u7ED3\u8BF7\u6C42\u4E0D\u7B26": "LT capture replay is incomplete or differs from the frozen request.",
  "LT \u8865\u91C7\u9010\u5C42\u8BB0\u5F55\u91CD\u590D": "Duplicate per-layer LT capture records.",
  "\u7B5B\u9009\u540E\u4F18\u5148\u5019\u9009\u7684\u8BC1\u636E\u53D1\u751F\u53D8\u5316": "Evidence for the priority candidate changed after screening.",
  "\u9884\u7B5B\u9009\u5F15\u7528\u7684\u8F93\u5165\u5DF2\u53D8\u5316": "Inputs referenced by prescreening changed.",
  "\u672C\u8F6E\u53EA\u80FD\u590D\u6838\u4E00\u4E2A\u81EA\u4E3B\u5F00\u53D1\u7684\u8865\u4E01": "Only one autonomously developed patch can be reviewed per run.",
  "\u5019\u9009\u5B9E\u73B0\u8BC1\u636E\u5185\u5BB9\u4E0E\u6307\u7EB9\u4E0D\u7B26": "Candidate implementation evidence does not match its fingerprint.",
  "\u5019\u9009\u6216\u8F93\u5165\u6307\u7EB9\u4E0D\u5339\u914D": "Candidate or input fingerprint mismatch.",
  "LT \u8865\u91C7\u7F3A\u5931\u6216\u5DF2\u914D\u5BF9\u7684\u5171\u540C\u7B7E\u540D\u5360\u6BD4\u4E0D\u8DB3\uFF0C\u6682\u505C\u63A8\u8350\u5B9E\u6D4B": "Testing recommendation paused. LT capture is missing or the share of matched common signatures is too low.",
  "\u590D\u6838\u6CA1\u6709\u9010\u9879\u8986\u76D6 {0}": "The review did not cover every item in {0}.",
  "\u7F3A\u5C11\u590D\u6838\u4F9D\u636E {0}": "Missing review rationale for {0}.",
  "\u7F3A\u5C11\u5DF2\u91C7\u7528\u77E5\u8BC6\u5E93\u65B9\u6CD5\u7684\u5206\u6790\u7ED3\u679C": "Analysis results are missing for the selected knowledge base method.",
  "\u9700\u8981\u8865\u5145\u65B9\u6CD5\u6267\u884C\u6216\u91CD\u5F00\u8BC1\u636E": "Provide evidence that the method was applied or the approach was reopened.",
  "\u5DF2\u6709\u4E0D\u540C\u590D\u6838\u6750\u6599\uFF1A{0}": "Different review material already exists: {0}",
  "\u8FBE\u5230\u5F00\u53D1\u4FEE\u590D\u4E0A\u9650": "Development repair limit reached.",
  "\u5019\u9009\u5F00\u53D1\u6821\u9A8C\u5931\u8D25\uFF0C\u4FDD\u7559\u73B0\u573A\u3002{0}": "Candidate development validation failed. State was preserved. {t0}",
  "S3 \u590D\u6838\u8C03\u7528\u5931\u8D25": "S3 review request failed.",
  "S3 \u8BC1\u636E\u51B2\u7A81": "Conflicting S3 evidence.",
  "S3 \u5DF2\u767B\u8BB0": "S3 registered",
  "\u672C\u8F6E\u6CA1\u6709\u5177\u5907\u7B7E\u540D\u547D\u4E2D\u548C\u5B8C\u6574\u56FA\u5B9A\u8F93\u5165\u7684\u5019\u9009": "No candidate in this run has both signature hits and fully pinned inputs.",
  "S3 \u4E09\u6B21\u590D\u6838\u4ECD\u672A\u901A\u8FC7\uFF1A{0}": "S3 review failed after three attempts: {t0}",
  "{0}.action \u5E94\u4E3A {1}\uFF1B{2}": "{0}.action must be {1}; {t2}",
  "{0}.action \u5E94\u4E3A {1}": "{0}.action must be {1}",
  "\u7EA0\u9519\u65F6\u590D\u6838\u51B3\u5B9A\u6216\u5019\u9009\u53D1\u751F\u53D8\u5316\uFF0C\u6682\u505C\u767B\u8BB0": "Registration paused. The review decision or candidate changed during correction.",
  "\u5F00\u53D1\u6D4B\u8BD5\u524D\u590D\u6838\u72B6\u6001\u4E0D\u7B26": "Review status mismatch before development testing.",
  "S3 \u672A\u5B8C\u6210\u767B\u8BB0": "S3 registration is incomplete.",
  "S3 \u5DF2\u767B\u8BB0\uFF1A{0}\uFF0C{1}": "S3 registered: {0}, {1}",
  // Knowledge and development test results
  "\u77E5\u8BC6\u5305\u76EE\u5F55\u4E0D\u5B58\u5728\u6216\u88AB\u91CD\u5B9A\u5411": "The knowledge package directory is missing or redirected.",
  "\u77E5\u8BC6\u5305\u5185\u7981\u6B62\u91CD\u5B9A\u5411": "Redirection is not allowed inside knowledge packages.",
  "\u77E5\u8BC6\u6761\u76EE\u7F16\u53F7\u65E0\u6548": "Invalid knowledge entry ID.",
  "\u77E5\u8BC6\u6587\u4EF6\u8DEF\u5F84\u65E0\u6548": "Invalid knowledge file path.",
  "\u77E5\u8BC6\u6587\u4EF6\u7F3A\u5931\u6216\u88AB\u91CD\u5B9A\u5411": "The knowledge file is missing or redirected.",
  "\u77E5\u8BC6\u6750\u6599\u53EF\u80FD\u542B\u6709\u51ED\u636E\uFF0C\u505C\u6B62\u53D1\u9001": "Transfer stopped. The knowledge material may contain credentials.",
  "\u77E5\u8BC6\u5305\u4EE3\u7801\u6587\u4EF6\u7C7B\u578B\u4E0D\u53D7\u652F\u6301": "Unsupported code file type in the knowledge package.",
  "\u77E5\u8BC6\u6587\u4EF6\u91CD\u590D": "Duplicate knowledge file.",
  "\u77E5\u8BC6\u5E93\u521D\u7B5B\u4E0E\u672C\u8F6E\u70ED\u70B9\u6216\u914D\u7F6E\u4E0D\u7B26": "Knowledge base screening does not match this run\u2019s hotspots or settings.",
  "\u77E5\u8BC6\u5E93\u7D22\u5F15\u5728\u521D\u7B5B\u540E\u53D1\u751F\u53D8\u5316": "The knowledge base index changed after initial screening.",
  "\u77E5\u8BC6\u5305\u4E0E\u521D\u7B5B\u6216\u6B63\u5F0F\u7D22\u5F15\u4E0D\u4E00\u81F4": "The knowledge package differs from the initial screening or official index.",
  "\u77E5\u8BC6\u5305\u7F16\u53F7\u6216\u7C7B\u578B\u4E0D\u7B26": "Knowledge package ID or type mismatch.",
  "\u65B9\u6CD5\u5DF2\u53D8\u5316": "The method changed.",
  "\u65B9\u6CD5\u8BF4\u660E\u6216\u9002\u7528\u6761\u4EF6\u5728\u521D\u7B5B\u540E\u53D1\u751F\u53D8\u5316": "The method description or eligibility criteria changed after initial screening.",
  "\u6CA1\u6709\u9009\u4E2D\u53EF\u5F15\u7528\u7684\u77E5\u8BC6\u6761\u76EE": "No knowledge entry is selected for citation.",
  "\u5FC5\u987B\u8BF4\u660E\u5B9E\u9645\u91C7\u7528\u7684\u77E5\u8BC6\u6761\u76EE\u53CA\u4F9D\u636E {0}": "Identify the knowledge entry used and explain why: {0}.",
  "\u5F15\u7528\u7684\u70ED\u70B9\u884C\u4E0D\u5C5E\u4E8E\u4F18\u5148\u77E5\u8BC6\u6761\u76EE": "The cited hotspot rows are not part of the priority knowledge entry.",
  "\u79FB\u690D\u4E0D\u5F97\u6539\u53D8\u77E5\u8BC6\u5305\u7684\u5F00\u53D1\u7C7B\u578B": "Porting must preserve the knowledge package\u2019s development type.",
  "\u5019\u9009\u77E9\u9635\u5F62\u72B6\u4E0E\u77E5\u8BC6\u6761\u76EE\u4E0D\u7B26": "The candidate matrix shape does not match the knowledge entry.",
  "\u5019\u9009 M \u8D85\u51FA\u77E5\u8BC6\u5305\u9002\u7528\u8303\u56F4": "Candidate M is outside the knowledge package\u2019s supported range.",
  "\u987B\u9010\u4E2A\u8BF4\u660E\u6240\u6709\u539F\u8865\u4E01\u5982\u4F55\u8F6C\u6362\u5230\u8FD0\u884C\u65F6\u5B9E\u73B0": "Explain how each original patch was converted to a runtime implementation.",
  "\u79FB\u690D\u6761\u76EE\u672A\u767B\u8BB0\u521D\u7B5B\u6765\u6E90": "The ported entry lacks a registered screening source.",
  "\u5F00\u53D1\u671F\u95F4\u77E5\u8BC6\u5305\u53D1\u751F\u53D8\u5316\uFF0C\u4FDD\u7559\u73B0\u573A": "The knowledge package changed during development. State was preserved.",
  "\u5916\u90E8\u77E5\u8BC6\u5E93\u7F3A\u5931\u6216\u5DF2\u88AB\u91CD\u5B9A\u5411": "The external knowledge base is missing or redirected.",
  "\u5916\u90E8\u77E5\u8BC6\u5E93\u76EE\u5F55\u53EA\u80FD\u5305\u542B network": "The external knowledge base directory may contain only network.",
  "\u65E7\u4EFB\u52A1\u7684\u77E5\u8BC6\u5E93\u7B5B\u9009\u7ED3\u679C\u4E0D\u80FD\u590D\u7528\uFF0C\u8BF7\u65B0\u5EFA\u4EFB\u52A1": "Knowledge screening results from an older task cannot be reused. Create a new task.",
  "\u7B5B\u9009\u7ED3\u679C\u542B\u975E\u516C\u5F00\u77E5\u8BC6\u6761\u76EE\uFF0C\u8BF7\u65B0\u5EFA\u4EFB\u52A1": "Screening results include non-public knowledge entries. Create a new task.",
  "\u7CBE\u5EA6\u5931\u8D25 M={0}\uFF0C\u8BEF\u5DEE\u500D\u6570\u4E0A\u9650 {1}\u3002\u5173\u5F00\u5173\u4E0D\u4E00\u81F4 M={2}\u3002\u5FC5\u987B\u4FEE\u590D\u5B9E\u73B0\uFF0C\u4E0D\u80FD\u66F4\u6539\u53C2\u8003\u3001\u57FA\u7EBF\u6216\u9A8C\u6536\u6807\u51C6\u3002": "Accuracy failed at M={0}. Maximum error ratio: {1}. Patch-off mismatch at M={2}. Fix the implementation without changing the reference, baseline or acceptance criteria.",
  "\u7CBE\u5EA6\u5931\u8D25 M={0}\uFF0C\u8BEF\u5DEE\u500D\u6570\u4E0A\u9650 {1}\u3002\u5173\u5F00\u5173\u4E0D\u4E00\u81F4 M={2}\u3002\u5FC5\u987B\u4FEE\u590D\u5B9E\u73B0\uFF0C\u4E0D\u80FD\u66F4\u6539\u53C2\u8003\u3001\u57FA\u7EBF\u6216\u9A8C\u6536\u6807\u51C6\u3002{3}": "Accuracy failed at M={0}. Maximum error ratio: {1}. Patch-off mismatch at M={2}. Fix the implementation without changing the reference, baseline or acceptance criteria. {t3}",
  "M={0} \u539F\u7248 {1} \u8865\u4E01 {2}\uFF0C{3}": "M={0}: original {1}, patched {2}; {t3}",
  "M={0} \u539F\u7248 {1} \u8865\u4E01 {2}": "M={0}: original {1}, patched {2}",
  "\u5F00\u53D1\u6D4B\u8BD5\u9000\u51FA\u5F02\u5E38": "Development test exited abnormally.",
  "\u5F00\u53D1\u6D4B\u8BD5\u811A\u672C\u6307\u7EB9\u53D8\u5316": "The development test script fingerprint changed.",
  "GPU \u5F00\u53D1\u6D4B\u8BD5\u8D85\u8FC7 {0} \u5206\u949F\uFF0C\u5DF2\u505C\u6B62\u5E76\u4FDD\u7559\u5019\u9009\u548C\u65E5\u5FD7\uFF0C\u7EE7\u7EED\u8FD0\u884C\u53EF\u590D\u6838\u5E76\u91CD\u6D4B\u8BE5\u5019\u9009": "GPU development test stopped after exceeding {0} minutes. The candidate and logs were saved. Resume to review and retest the candidate.",
  "\u5F00\u53D1\u6D4B\u8BD5\u8D44\u6E90\u4E0D\u8DB3\u6216\u5916\u90E8\u4E2D\u65AD\uFF0C\u4FDD\u7559\u73B0\u573A": "The development test ran out of resources or was interrupted externally. State was preserved.",
  "\u5F00\u53D1\u6D4B\u8BD5\u672A\u6B63\u5E38\u542F\u52A8\uFF0C\u68C0\u67E5\u8BBE\u5907\u548C\u9A71\u52A8\u65E5\u5FD7": "The development test did not start normally. Check the device and driver logs.",
  "\u5F53\u524D\u73AF\u5883\u672A\u542F\u7528\u540C\u673A\u5F00\u53D1\u9A8C\u8BC1": "Local development validation is disabled in this environment.",
  "\u5DF2\u6709\u5F00\u53D1\u6D4B\u8BD5\u8FDB\u884C\u4E2D": "A development test is already running.",
  "\u5F85\u6D4B\u7248\u672C\u4E0E\u5F00\u53D1\u8BB0\u5F55\u4E0D\u7B26": "The version to test does not match the development record.",
  "\u5DF2\u6709\u5BA1\u6838\u8BB0\u5F55\uFF0C\u505C\u6B62\u91CD\u590D\u8BD5\u9A8C": "A review record already exists. Duplicate testing stopped.",
  "\u590D\u6838\u540E\u5F00\u53D1\u5305\u5DF2\u53D8\u5316": "The development package changed after review.",
  "\u5F00\u53D1\u8F6E\u6B21\u4E0D\u7B26": "Development attempt mismatch.",
  "\u5DF2\u901A\u8FC7\u5019\u9009\u590D\u6838\uFF0C\u6B63\u5728\u505A\u72EC\u7ACB\u5FAE\u57FA\u51C6": "Candidate review passed. Running an independent microbenchmark.",
  "\u5F00\u53D1\u6D4B\u8BD5\u671F\u95F4\u8F93\u5165\u53D1\u751F\u53D8\u5316": "Inputs changed during development testing.",
  "\u5F00\u53D1\u6D4B\u8BD5\u5931\u8D25\uFF0C\u8FBE\u5230\u4FEE\u590D\u4E0A\u9650": "Development test failed. Repair limit reached.",
  "\u5DF2\u8FBE\u5F00\u53D1\u4FEE\u590D\u4E0A\u9650\uFF0C\u672A\u767B\u8BB0 S3\uFF0C\u4FDD\u7559\u672C\u8F6E\u5931\u8D25\u8BC1\u636E": "Repair limit reached. S3 was not registered. Failure evidence was saved for this run.",
  "\u5DF2\u5B58\u5728\u5BA1\u6838\u8BB0\u5F55": "A review record already exists.",
  "\u7F3A\u5C11\u539F\u59CB\u5F00\u53D1\u8349\u7A3F\uFF0C\u4E0D\u80FD\u81EA\u52A8\u4FEE\u590D": "Automatic repair requires the original development draft.",
  // S4 candidate and microbenchmark checks
  "\u81EA\u4E3B\u7814\u7A76\u4EFB\u52A1\u4E0D\u63A5\u53D7\u5DF2\u6709\u8865\u4E01": "Autonomous research tasks cannot use existing patches.",
  "\u5019\u9009\u4E0E\u5F53\u524D\u6A21\u578B\u3001\u5361\u6570\u6216\u6E90\u7801\u4E0D\u517C\u5BB9": "The candidate is incompatible with the current model, GPU count or source code.",
  "S4 \u5F00\u53D1\u6E05\u5355\u5728\u542F\u52A8\u65F6\u53D8\u5316": "The S4 development manifest changed at startup.",
  "S4 \u5B9E\u9645\u6E90\u7801\u4E0E\u672C\u8F6E\u56FA\u5B9A\u7684\u7248\u672C\u4E0D\u4E00\u81F4": "The S4 source does not match the version pinned for this run.",
  "\u5FAE\u57FA\u51C6\u811A\u672C\u5DF2\u53D8\u5316\uFF0C\u4FDD\u7559\u539F\u65AD\u70B9": "The microbenchmark script changed. The original checkpoint was preserved.",
  "\u771F\u5B9E\u6743\u91CD FP64 \u53CA\u5173\u95ED\u5F00\u5173\u68C0\u67E5": "FP64 and patch-off checks with actual weights",
  "\u670D\u52A1\u5192\u70DF\u3001\u8F93\u51FA\u957F\u5EA6\u53CA\u5B9E\u9645\u547D\u4E2D\u4EFD\u989D": "Service smoke test, output length and actual hit rate",
  "\u56FA\u5B9A\u5F62\u72B6\u4E0B\u9A8C\u8BC1 {0} \u5019\u9009\u5B9E\u73B0": "Verify the {0} candidate implementation with fixed shapes",
  "\u5019\u9009\u6570\u636E\u5DF2\u53D8\u5316": "Candidate data changed.",
  "\u672C\u8F6E\u7F3A\u5C11\u6309\u9700\u8865\u91C7\u6388\u6743": "On-demand capture is not authorized for this run.",
  "\u6309\u9700\u8865\u91C7\u6587\u4EF6\u7F3A\u5931\u6216\u88AB\u91CD\u5B9A\u5411": "An on-demand capture file is missing or redirected.",
  "\u6309\u9700\u8865\u91C7\u6587\u4EF6\u6307\u7EB9\u5DF2\u53D8\u5316": "The on-demand capture file fingerprint changed.",
  "\u6309\u9700\u8865\u91C7\u6587\u4EF6\u4E0E S3 \u767B\u8BB0\u8BB0\u5F55\u4E0D\u4E00\u81F4": "On-demand capture files do not match the S3 registration record.",
  "\u5F00\u53D1\u6E05\u5355\u672A\u56FA\u5B9A\u6309\u9700\u8865\u91C7\u6458\u8981": "The development manifest does not pin the on-demand capture summary.",
  "\u6309\u9700\u8865\u91C7\u6458\u8981\u4E3A\u7A7A": "The on-demand capture summary is empty.",
  "\u6309\u9700\u8865\u91C7\u65B9\u5F0F\u6216\u884C\u53F7\u65E0\u6548": "Invalid on-demand capture mode or row numbers.",
  "\u6309\u9700\u8865\u91C7\u7F16\u53F7\u91CD\u590D\u6216\u4E0D\u5339\u914D": "Duplicate or mismatched on-demand capture ID.",
  "\u6309\u9700\u8865\u91C7\u7ED3\u679C\u4E0E\u672C\u8F6E\u8F93\u5165\u6216\u5B8C\u6210\u6807\u8BB0\u4E0D\u4E00\u81F4": "On-demand capture results do not match this run\u2019s inputs or completion marker.",
  "\u6309\u9700\u8865\u91C7\u7F3A\u5C11\u672C\u8F6E\u539F\u7248\u56DE\u653E\u6388\u6743": "On-demand capture lacks permission to replay the original version for this run.",
  "\u6309\u9700\u8865\u91C7\u62A5\u544A\u7F3A\u5C11\u539F\u59CB\u8FFD\u8E2A\u6216\u56DE\u653E\u8BB0\u5F55": "The on-demand capture report lacks the original trace or replay record.",
  "\u6309\u9700\u8865\u91C7\u539F\u59CB\u8D44\u6599\u65E0\u6548": "Invalid raw on-demand capture data.",
  "\u6309\u9700\u8865\u91C7\u56DE\u653E\u8BB0\u5F55\u5DF2\u53D8\u5316": "The on-demand capture replay record changed.",
  "\u77E5\u8BC6\u6761\u76EE\u4F4D\u7F6E\u65E0\u6548": "Invalid knowledge entry location.",
  "\u77E5\u8BC6\u5305\u7F3A\u5931\u6216\u88AB\u91CD\u5B9A\u5411": "The knowledge package is missing or redirected.",
  "\u539F\u77E5\u8BC6\u5305\u5728\u5F00\u53D1\u540E\u53D1\u751F\u53D8\u5316": "The original knowledge package changed after development.",
  "\u79FB\u690D\u4EE3\u7801\u4E0E\u521D\u7B5B\u6765\u6E90\u4E0D\u7B26": "The ported code does not match the initial screening source.",
  "\u79FB\u690D\u8BB0\u5F55\u4E0E\u5DF2\u6838\u5BF9\u7684\u77E5\u8BC6\u5305\u4E0D\u4E00\u81F4": "The porting record does not match the verified knowledge package.",
  "\u542B Triton \u5185\u6838\u5B9E\u73B0\uFF0C\u5FC5\u987B\u6309\u65B0\u5EFA\u6216\u4FEE\u6539\u5185\u6838\u8FDB\u884C\u8BBF\u5B58\u68C0\u67E5": "The implementation contains a Triton kernel. Run the memory checks required for new or modified kernels.",
  "\u5F00\u53D1\u5019\u9009\u7F16\u53F7\u65E0\u6548": "Invalid development candidate ID.",
  "\u5F00\u53D1\u5019\u9009\u8F93\u5165\u5FC5\u987B\u72EC\u7ACB\u5E76\u5B8C\u6574\u56FA\u5B9A": "Development candidate inputs must be independent and fully pinned.",
  "\u8BF7\u63D0\u4F9B\u771F\u5B9E\u5F00\u53D1\u7C7B\u578B\u548C\u4F9D\u636E\uFF0C\u4E13\u9879\u7ED3\u8BBA\u7531\u5B9E\u6D4B\u751F\u6210": "Specify the actual development type and rationale. Test results determine the individual findings.",
  "\u5F00\u53D1\u5019\u9009\u5F62\u72B6\u65E0\u6548": "Invalid development candidate shape.",
  "\u5F00\u53D1\u8F93\u5165\u4E0D\u7B26\u6216\u6709\u91CD\u5B9A\u5411\uFF1A{0}": "Development input mismatch or redirection: {0}",
  "\u5F00\u53D1\u6E05\u5355\u4E0D\u53EF\u91CD\u5B9A\u5411": "The development manifest cannot be redirected.",
  "\u5019\u9009\u7F3A\u5C11\u672C\u8F6E\u81EA\u4E3B\u5F00\u53D1\u8BB0\u5F55\u6216\u5F15\u7528\u4E86\u5DF2\u6709\u8865\u4E01": "The candidate lacks an autonomous development record for this run or references an existing patch.",
  "\u672C\u8F6E\u5F00\u53D1\u5F15\u7528\u7684\u8865\u91C7\u7ED3\u679C\u5DF2\u53D8\u5316": "Capture results used during development changed.",
  "\u5F00\u53D1\u5019\u9009\u4E0E\u5F53\u524D\u6A21\u578B\u3001\u6E90\u7801\u3001\u7AD9\u70B9\u6216 S2 \u6307\u7EB9\u4E0D\u4E00\u81F4": "The development candidate does not match the current model, source, environment or S2 fingerprint.",
  "S3 \u5BA1\u6838\u8BB0\u5F55\u672A\u767B\u8BB0\u6216\u5DF2\u53D8\u5316": "The S3 review record was not registered or has changed.",
  "\u5F00\u53D1\u5019\u9009\u4E0E S3 \u590D\u6838\u901A\u8FC7\u7684\u4EE3\u7801\u4E0D\u4E00\u81F4": "The development candidate differs from the code approved in S3.",
  "\u5DF2\u767B\u8BB0\u7684\u5F00\u53D1\u5019\u9009\u53D1\u751F\u53D8\u5316\uFF0C\u505C\u6B62\u542F\u52A8\u6D4B\u91CF": "The registered development candidate changed. Measurements will not start.",
  "\u5F00\u53D1\u5019\u9009\u8FD0\u884C\u73AF\u5883\u4E0D\u80FD\u5305\u542B\u51ED\u636E\u6216\u63A7\u5236\u9762\u53D8\u91CF": "The development candidate environment cannot contain credentials or control plane variables.",
  "S4 \u5F00\u53D1\u5019\u9009\u8F93\u5165\u5DF2\u53D8\u5316": "S4 development candidate inputs changed.",
  "\u5F00\u53D1\u5019\u9009\u7684\u5F00\u5173\u6216\u5165\u53E3\u65E0\u6548": "Invalid development candidate flag or entry point.",
  "\u5DF2\u5BA1\u5019\u9009\u6E05\u5355\u53D8\u5316": "The reviewed candidate manifest changed.",
  "\u5F00\u53D1\u5019\u9009\u7684\u5B9E\u6D4B\u5165\u53E3\u6216\u811A\u672C\u88AB\u66FF\u6362": "The development candidate\u2019s test entry point or script was replaced.",
  "\u771F\u5B9E\u5C42\u3001\u8F93\u5165\u5F62\u72B6\u6216\u5FAE\u57FA\u51C6\u6307\u7EB9\u4E0D\u7B26": "Actual layer, input shape or microbenchmark fingerprint mismatch.",
  "\u5F00\u53D1\u5FAE\u57FA\u51C6\u4E0E\u51BB\u7ED3\u7684\u9A8C\u6536\u6761\u4EF6\u4E0D\u7B26": "The development microbenchmark does not match the frozen acceptance criteria.",
  "\u5173\u95ED\u8865\u4E01\u65E0\u6CD5\u8FD8\u539F\u539F\u59CB\u7ED3\u679C": "Disabling the patch did not restore the original result.",
  "\u5FAE\u57FA\u51C6\u7CBE\u5EA6\u9A8C\u8BC1\u672A\u901A\u8FC7": "Microbenchmark accuracy check failed.",
  "\u8981\u6C42\u9010\u4F4D\u4E00\u81F4\u7684\u5019\u9009\u5B58\u5728\u6570\u503C\u504F\u5DEE": "Candidate results differ where a bitwise match is required.",
  "\u5FAE\u57FA\u51C6\u5B9E\u6D4B\u8BEF\u5DEE\u8D85\u8FC7\u51BB\u7ED3\u4E0A\u9650": "Measured microbenchmark error exceeds the frozen limit.",
  "\u5FAE\u57FA\u51C6\u539F\u59CB\u8017\u65F6\u4E0E\u6C47\u603B\u4E0D\u4E00\u81F4": "Raw microbenchmark timings do not match the summary.",
  "\u5FAE\u57FA\u51C6\u8017\u65F6\u4E0E\u63D0\u901F\u6BD4\u4E0D\u4E00\u81F4": "Microbenchmark timings do not match the speedup ratio.",
  "\u672A\u53D6\u5F97\u8BBF\u5B58\u68C0\u67E5\u96F6\u9519\u8BEF\u7684\u8BB0\u5F55": "No error-free memory check was recorded.",
  "\u5DF2\u6709\u8BBF\u5B58\u68C0\u67E5\u8BB0\u5F55\u53D1\u751F\u53D8\u5316": "The existing memory check record changed.",
  "\u65B0\u5EFA\u6216\u4FEE\u6539\u5185\u6838\u9700\u8981\u53EF\u7528\u7684 compute-sanitizer \u505A\u8BBF\u5B58\u68C0\u67E5": "New or modified kernels require compute-sanitizer for memory checks.",
  "\u8BBF\u5B58\u68C0\u67E5\u5DF2\u6709\u8BB0\u5F55\uFF0C\u4FDD\u7559\u5DF2\u6709\u8BC1\u636E\uFF0C\u4E0D\u81EA\u52A8\u8986\u76D6": "A memory check is already recorded. Existing evidence will not be overwritten automatically.",
  "\u771F\u5B9E\u547D\u4E2D\u4E0D\u5C5E\u4E8E\u5DF2\u9A8C\u8BC1\u7684\u5FAE\u57FA\u51C6\u5F62\u72B6": "Actual hits fall outside the shapes verified by the microbenchmark.",
  "\u771F\u5B9E\u5C42\u6570\u503C\u3001\u5173\u95ED\u5F00\u5173\u4E00\u81F4\u6027\u548C\u5B8C\u6574\u8DEF\u5F84\u51B7/\u70ED\u8017\u65F6": "Actual layer values, patch-off consistency and full-path cold/warm timings",
  "{0} \u4E2A\u5F62\u72B6\uFF0CM={1} \u81F3 {2}\uFF0C\u4E24\u7AEF\u5747\u5DF2\u5B9E\u6D4B": "{0} shapes, M={1} to {2}, both endpoints tested",
  "\u670D\u52A1\u5192\u70DF\u3001\u8F93\u51FA\u957F\u5EA6\u548C\u751F\u4EA7\u8C03\u7528\u547D\u4E2D": "Service smoke test, output length and production call hits",
  "\u96F6\u8BF7\u6C42\u9519\u8BEF\uFF0C\u547D\u4E2D {0}/{1} \u6B21": "No request errors, {0}/{1} hits",
  "\u767B\u8BB0\u524D\u8BBF\u5B58\u8BB0\u5F55\u53D1\u751F\u53D8\u5316": "The memory check record changed before registration.",
  "\u72EC\u7ACB\u8BBF\u5B58\u68C0\u67E5": "Independent memory check",
  "compute-sanitizer \u62A5\u544A 0 \u4E2A\u9519\u8BEF": "compute-sanitizer reported 0 errors",
  // S5 performance, interrupted measurements and S7 delivery
  "\u542F\u52A8\u5E76\u53D1\u68C0\u67E5\u672A\u901A\u8FC7\u6216\u7F13\u5B58\u4E0D\u4E00\u81F4\uFF1A\u8981\u6C42\u5E76\u53D1 {0}\uFF0C\u5B9E\u9645\u5BB9\u91CF {1}\uFF0C\u5BF9\u7167 {2}\uFF1B\u672C\u8F6E\u4E0D\u80FD\u7528\u4E8E\u6027\u80FD\u5BF9\u6BD4\uFF0C\u8BF7\u6838\u5BF9 server.log": "Startup concurrency check failed or cache mismatch: required concurrency {0}, capacity {1}, baseline {2}. This round cannot be used for performance comparison. Check server.log.",
  "\u5F53\u524D\u5019\u9009\u5DF2\u53D8\u5316\uFF0C\u4E0D\u80FD\u7EED\u8DD1": "Cannot resume because the current candidate changed.",
  "\u51BB\u7ED3\u914D\u7F6E\u5DF2\u53D8\u5316\uFF0C\u4E0D\u80FD\u7EED\u8DD1": "Cannot resume because the frozen settings changed.",
  "\u7F3A\u5C11\u51BB\u7ED3\u8BA1\u5212\uFF0C\u9700\u8981\u5148\u6838\u5BF9\u4E2D\u65AD\u73B0\u573A": "The frozen plan is missing. Inspect the interrupted run first.",
  "\u5DF2\u6709\u672A\u4F7F\u7528\u7684\u542F\u52A8\u786E\u8BA4\uFF0C\u9700\u8981\u5148\u6838\u5BF9": "An unused launch confirmation exists. Check it first.",
  "\u5DF2\u8FDB\u5165\u7EDF\u8BA1\u6216\u673A\u5236\u9636\u6BB5\uFF0C\u9700\u8981\u6838\u5BF9\u8BE5\u9636\u6BB5\u73B0\u573A\uFF0C\u4E0D\u80FD\u91CD\u542F A/B": "Statistical analysis or mechanism verification has started. Check that stage. A/B testing cannot be restarted.",
  "\u6E90\u7801\u3001\u95E8\u69DB\u6216\u8FFD\u8E2A\u8BA1\u5212\u4E0E\u539F\u8BA1\u5212\u4E0D\u4E00\u81F4\uFF0C\u4E0D\u80FD\u7EED\u8DD1": "Cannot resume. The source, thresholds or trace plan differ from the original plan.",
  "{0} \u6709\u672A\u5B8C\u6210\u6216\u4E71\u5E8F\u7ED3\u679C\uFF0C\u9700\u8981\u6838\u5BF9\uFF1B\u4E0D\u4F1A\u81EA\u52A8\u91CD\u6D4B": "{0}: results are incomplete or out of order. Review them manually. Tests will not rerun automatically.",
  "{0} \u7F3A\u5C11\u5B8C\u6574\u6027\u80FD\u8BC1\u636E": "{0}: performance evidence is incomplete.",
  "{0}/{1} \u5DF2\u53D8\u5316\uFF0C\u4E0D\u80FD\u7EED\u8DD1": "Cannot resume because {0}/{1} changed.",
  "\u7F3A\u5C11\u6027\u80FD\u6D4B\u91CF\u8BB0\u5F55": "Performance measurement records are missing.",
  "\u673A\u5236\u6838\u9A8C\u672A\u901A\u8FC7\uFF1A{0}": "Mechanism verification failed: {t0}",
  "\u673A\u5236\u8BC1\u636E\u5728\u9884\u68C0\u540E\u53D1\u751F\u53D8\u5316": "Mechanism evidence changed after preflight.",
  "\u6CA1\u6709\u6B63\u5728\u6D4B\u91CF\u7684\u5019\u9009": "No candidate is being measured.",
  "\u8BE5\u4EFB\u52A1\u4F7F\u7528\u65E7\u7248\u6267\u884C\u5668\uFF0C\u5C1A\u672A\u63A5\u5165\u5B89\u5168\u6682\u505C": "This task uses an older runner that does not support safe pausing.",
  "\u5F53\u524D\u4E0D\u5728\u53EF\u6682\u505C\u7684\u6027\u80FD\u6D4B\u91CF\u9636\u6BB5": "The current stage is not a performance measurement that can be paused.",
  "\u7528\u6237\u8BF7\u6C42\u5728\u5B8C\u6574\u6D4B\u91CF\u8FB9\u754C\u6682\u505C": "The user requested a pause after the current measurement finishes.",
  "\u6267\u884C\u5668\u5DF2\u7ECF\u9000\u51FA\uFF0C\u8BF7\u5148\u6838\u5BF9\u4E2D\u65AD\u72B6\u6001": "The runner exited. Check the interruption status first.",
  "\u547D\u4E2D\u8BB0\u5F55\u5019\u9009\u4E0D\u7B26": "The candidate in the hit record does not match.",
  "\u56FE\u56DE\u653E\u6B21\u6570\u65E0\u6548": "Invalid graph replay count.",
  "\u547D\u4E2D\u5F62\u72B6\u8D85\u51FA\u8865\u4E01\u8303\u56F4": "The hit shape is outside the patch\u2019s supported range.",
  "\u65E0\u6CD5\u8BC6\u522B\u5DF2\u5BA1\u6838\u7684\u539F\u7248\u7B97\u5B50\u7B7E\u540D": "Cannot identify the reviewed original operator signature.",
  "\u672A\u786E\u8BA4\u539F\u7248\u76EE\u6807\u7B97\u5B50\u88AB\u8865\u4E01\u66FF\u6362": "Could not confirm that the patch replaced the original target operator.",
  "\u65E0\u6CD5\u914D\u5BF9\u8865\u4E01\u8BA1\u7B97\u4E0E\u5408\u5E76\u5F00\u9500": "Cannot pair patch computation with merge overhead.",
  "\u8BA1\u5165\u5408\u5E76\u540E\u672A\u89C2\u5BDF\u5230\u76EE\u6807\u8BA1\u7B97\u52A0\u901F\uFF0C\u9700\u590D\u6838": "No target speedup was observed after including merge overhead. Review required.",
  "\u5019\u9009\u3001\u57FA\u7EBF\u6E90\u7801\u6216\u914D\u7F6E\u5DF2\u6539\u53D8": "The candidate, baseline source or settings changed.",
  "\u76EE\u6807\u7B97\u5B50\u7B7E\u540D\u4E0D\u7B26": "Target operator signature mismatch.",
  "\u5FAE\u57FA\u51C6\u6216\u547D\u4E2D\u9A8C\u6536\u7F3A\u5931": "Microbenchmark or hit verification is missing.",
  "\u6027\u80FD\u7ED3\u8BBA\u6216\u914D\u5BF9\u6570\u636E\u4E0E\u5B8C\u6210\u8BB0\u5F55\u4E0D\u7B26": "The performance verdict or paired data differs from the completion record.",
  "\u9A8C\u6536\u6761\u4EF6\u53D8\u5316": "Acceptance criteria changed.",
  "\u4E24\u7EC4\u5B9E\u9A8C\u7684\u51BB\u7ED3\u914D\u7F6E\u4E0D\u4E00\u81F4": "The two experiment groups have different frozen settings.",
  "\u8865\u4E01\u6216\u51BB\u7ED3\u8F93\u5165\u5DF2\u6539\u53D8": "The patch or frozen inputs changed.",
  "\u8FFD\u8E2A\u89D2\u8272\u6216\u91C7\u6837\u7A97\u53E3\u4E0D\u7B26": "Trace role or sampling window mismatch.",
  "{0} \u6D4B\u91CF\u6587\u4EF6\u5DF2\u6539\u53D8": "{0}: measurement files changed.",
  "{0} \u542F\u52A8\u7248\u672C\u4E0D\u7B26": "{0}: launch version mismatch.",
  "{0} \u6CA1\u6709\u5B9E\u9645\u8865\u4E01\u547D\u4E2D": "{0}: no actual patch hits.",
  "\u539F\u7248\u6DF7\u5165\u8865\u4E01\u547D\u4E2D\u8BB0\u5F55": "The original version contains patch hit records.",
  "\u6027\u80FD\u8F6E\u6B21\u4E0D\u5B8C\u6574": "Performance rounds are incomplete.",
  "{0} \u6D4B\u91CF\u5F02\u5E38": "{0}: measurement error.",
  "LT_SMALL_DENSE \u4EE3\u7406\u4F9D\u636E\u7528\u6237\u6388\u6743\u590D\u6838\uFF0CTRACE_O \u539F\u7248\u3001TRACE_Q \u8865\u4E01\u7248\u3002\u8865\u4E01\u5404\u8F6E\u5747\u547D\u4E2D\uFF0C\u5206\u5757\u77E9\u9635\u8BA1\u7B97\u66FF\u6362\u76EE\u6807\u7B97\u5B50\uFF0C\u542B\u5408\u5E76\u5F00\u9500\u7684\u6BCF\u6B21\u5E73\u5747\u8017\u65F6 {0}\u2192{1} \u5FAE\u79D2\uFF0C\u4E0B\u964D {2}%\u3002\u8BC1\u636E SHA256 {3}": "User-authorized agent review of LT_SMALL_DENSE: TRACE_O original, TRACE_Q patched. The patch ran in every round, replacing the target operator with tiled matrix computation. Average time per call including merge overhead: {0}\u2192{1} \u03BCs, down {2}%. Evidence SHA256: {3}",
  "\u5F00\u53D1\u5019\u9009\u4E0E\u672C\u8F6E\u5C01\u5B58\u8BB0\u5F55\u4E0D\u7B26": "The development candidate does not match the sealed record for this run.",
  "S7 \u5F00\u53D1\u5019\u9009\u7684\u8BC1\u636E\u6216\u4EA4\u4ED8\u6587\u4EF6\u672A\u901A\u8FC7\u6821\u9A8C\uFF0C\u672A\u5F00\u653E\u4E0B\u8F7D": "Download unavailable. S7 verification failed for the development candidate\u2019s evidence or delivery files."
};

// src/locales/setup.js
var setup_default = {
  // Server setup and SSH connection
  "\u8FDE\u63A5\u8BBE\u7F6E": "Connection settings",
  "\u670D\u52A1\u5668\u914D\u7F6E": "Server settings",
  "\u914D\u7F6E SSH": "Set up SSH",
  "SSH \u767B\u5F55": "SSH login",
  "\u63A8\u7406\u8DEF\u5F84": "Inference paths",
  "L3 \u9AD8\u7EA7": "Advanced L3",
  "\u73AF\u5883\u914D\u7F6E": "Environment setup",
  "\u73AF\u5883\u914D\u7F6E \xB7 \u7B2C {0} / 4 \u6B65": "Environment setup \xB7 Step {0} of 4",
  "\u672C\u5730 Python": "Local Python",
  "GPU \u670D\u52A1\u5668": "GPU server",
  "\u672A\u68C0\u6D4B\u5230\u663E\u5361": "No GPUs detected",
  "\u4E0B\u4E00\u6B65": "Next",
  "\u8BF7\u7A0D\u5019\u2026": "Please wait\u2026",
  "\u68C0\u67E5\u4F9D\u8D56": "Check dependencies",
  "\u542F\u52A8\u5192\u70DF": "Start smoke test",
  "\u5C01\u5B58 S0": "Seal S0",
  "\u9AD8\u7EA7\u624B\u52A8\u914D\u7F6E": "Advanced manual setup",
  "\u672C\u5730 Python \u8FD0\u884C\u65F6": "Local Python runtime",
  "\u4F9B AGH \u4E3B\u673A\u4E0A\u7684 PAA \u5F15\u64CE\u4F7F\u7528\uFF0C\u4E0D\u4FEE\u6539\u7CFB\u7EDF Python \u6216\u8FDC\u7A0B GPU \u670D\u52A1\u5668\u3002": "Used by PAA on the AGH host. Leaves system Python and the remote GPU server unchanged.",
  "\u91CD\u65B0\u68C0\u6D4B": "Check again",
  "\u4E0B\u8F7D\u5E76\u5B89\u88C5": "Download and install",
  "\u5185\u7F6E\u5305\u5F85\u5B89\u88C5": "Bundled \xB7 Not installed",
  "\u672A\u4E0B\u8F7D": "Not downloaded",
  "\u4ECE\u5185\u7F6E\u5305\u5B89\u88C5": "Install from bundle",
  "\u6B63\u5728\u51C6\u5907\u2026": "Preparing\u2026",
  "\u5B89\u88C5\u672A\u5B8C\u6210": "Installation incomplete",
  "\u6B63\u5728\u68C0\u6D4B\u672C\u5730 Python \u8FD0\u884C\u65F6\u2026": "Checking the local Python runtime\u2026",
  "SSH \u8FDE\u63A5\u7BA1\u7406": "Manage SSH connections",
  "\u8FDE\u63A5\u7BA1\u7406": "Manage",
  "SSH \u767B\u5F55\u8BF4\u660E": "SSH sign-in help",
  "\u91CD\u65B0\u8FDE\u63A5": "Reconnect",
  "\u65AD\u5F00\u8FDE\u63A5": "Disconnect",
  "\u5220\u9664\u914D\u7F6E": "Delete settings",
  "\u4EC5\u79FB\u9664 SSH \u914D\u7F6E\uFF0C\u4FDD\u7559\u79C1\u94A5\u3001\u52A9\u624B\u3001\u8BC4\u6D4B\u6570\u636E\u548C\u8FDC\u7A0B\u6587\u4EF6\u3002": "Only SSH settings will be removed. Your private key, assistant, evaluation data and remote files will be kept.",
  "\u63D2\u4EF6\u7684\u8FDC\u7AEF\u7EC4\u4EF6\u5DF2\u66F4\u65B0\u3002\u539F\u8BB0\u5F55\u53EF\u5728\u6DF1\u5EA6\u4F18\u5316\u548C API \u4EFB\u52A1\u4E2D\u53EA\u8BFB\u67E5\u770B\u3002\u91CD\u65B0\u68C0\u6D4B\u5E76\u521D\u59CB\u5316\u540E\uFF0C\u4F1A\u6838\u5BF9\u80FD\u5426\u6CBF\u7528 S0\u3002": "The plugin\u2019s remote components have changed. Previous records are read-only in Deep optimization and API tasks. Check and initialize the server again to see if S0 can be reused.",
  "\u5347\u7EA7\u524D\u68C0\u67E5\u4EFB\u52A1": "Check tasks before upgrading",
  "\u914D\u7F6E\u8FDB\u5EA6": "Setup progress",
  "\u73AF\u5883\u68C0\u6D4B": "Environment check",
  "L3 \u73AF\u5883\u5411\u5BFC": "L3 setup wizard",
  "\u914D\u7F6E L3 \u667A\u80FD\u52A9\u624B": "Set up the L3 assistant",
  "\u8349\u7A3F\u672A\u751F\u6548": "Draft not active",
  "\u6062\u590D\u751F\u6548\u914D\u7F6E": "Restore active settings",
  "\u4E3B\u673A\u5730\u5740\u6216 SSH \u522B\u540D": "Host or SSH alias",
  "\u4F8B\u5982 gpu-prod": "e.g. gpu-prod",
  "\u7528\u6237\u540D": "Username",
  "\u9009\u586B": "Optional",
  "SSH \u9ED8\u8BA4\u7528\u6237": "Default SSH user",
  "\u7AEF\u53E3": "Port",
  "\u79C1\u94A5\u8DEF\u5F84": "Private key path",
  "\u586B\u5199 AGH \u4E3B\u673A\u4E0A\u7684\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u7559\u7A7A\u4F7F\u7528\u9ED8\u8BA4 SSH \u914D\u7F6E\u6216 SSH Agent\u3002\u4E0D\u8981\u7C98\u8D34\u79C1\u94A5\u6216\u5BC6\u7801\u3002": "Enter an absolute path on the AGH host. Leave blank to use the default SSH settings or SSH agent. Do not paste a private key or password.",
  "\u63A8\u7406\u73AF\u5883": "Inference environment",
  "\u8FDC\u7A0B Linux \u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u7559\u7A7A\u81EA\u52A8\u68C0\u6D4B": "Absolute Linux paths on the server. Leave blank to auto-detect.",
  "SGLang Python \u8DEF\u5F84": "SGLang Python path",
  "\u8BF7\u8F93\u5165\u8FDC\u7A0B\u7EDD\u5BF9\u8DEF\u5F84": "Enter an absolute path on the server",
  "\u6A21\u578B\u76EE\u5F55\u6216\u5176\u7236\u76EE\u5F55": "Model directory or its parent",
  "SGLang \u6E90\u7801\u76EE\u5F55": "SGLang source directory",
  "\u53EF\u586B\u4ED3\u5E93\u6839\u76EE\u5F55\u6216 python \u5B50\u76EE\u5F55\u3002\u8C03\u4F18\u548C L3 \u5192\u70DF\u4F1A\u8FD0\u884C\u5176\u4E2D\u7684\u4EE3\u7801\uFF0C\u8BF7\u53EA\u4F7F\u7528\u53EF\u4FE1\u6E90\u7801\u3002": "Enter the repository root or its python subdirectory. Tuning and L3 smoke tests run this code, so use only trusted sources.",
  "\u672C\u6B21\u68C0\u6D4B\u5DF2\u6388\u6743\u7684\u4ED3\u5E93\u5916\u8DEF\u5F84": "External paths approved for this check",
  "\u6E05\u9664\u8349\u7A3F\u6388\u6743": "Clear draft approvals",
  "\u4FEE\u6539\u4EFB\u4E00\u8F93\u5165\u9879\u4F1A\u6E05\u9664\u8349\u7A3F\u6388\u6743\u3002\u53EA\u6709\u91CD\u65B0\u521D\u59CB\u5316\u540E\u624D\u4F1A\u66FF\u6362\u751F\u6548\u914D\u7F6E\u3002": "Editing any field clears the draft approvals. Active settings will only change when you initialize again.",
  "\u9AD8\u7EA7\u8DEF\u5F84": "Advanced paths",
  "\u4EC5 L3 \u6DF1\u5EA6\u5B9E\u9A8C\u9700\u8981": "Only for L3 experiments",
  "\u5DF2\u6709\u7AD9\u70B9\u53EF\u624B\u52A8\u586B\u5199\u8FDC\u7A0B\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4E0D\u652F\u6301 ~ \u6216\u73AF\u5883\u53D8\u91CF\u3002\u9996\u6B21\u914D\u7F6E\u8BF7\u7559\u7A7A\u7AD9\u70B9\u4E0E\u53C2\u8003\u5B9E\u9A8C\uFF0C\u521D\u59CB\u5316\u5DE5\u4F5C\u533A\u540E\u4F7F\u7528\u7B2C 4 \u6B65\u5411\u5BFC\u3002\u4EFB\u52A1\u6839\u76EE\u5F55\u7559\u7A7A\u4F7F\u7528\u5DE5\u4F5C\u533A\uFF0C\u6307\u5B9A\u65F6\u4F1A\u5728\u5176\u4E0B\u6309\u7528\u6237\u548C\u90E8\u7F72\u7248\u672C\u5206\u76EE\u5F55\u3002": "For an existing site, enter absolute paths on the server without ~ or environment variables. For first-time setup, leave the site and reference run blank, initialize the workspace, then use the wizard in step 4. Leave the task root blank to use the workspace, or specify a root for subdirectories by user and deployment version.",
  "\u7AD9\u70B9\u914D\u7F6E\u6587\u4EF6": "Site configuration file",
  "\u53C2\u8003\u5B9E\u9A8C\u76EE\u5F55\uFF08\u5DF2\u5C01\u5B58 S0\uFF09": "Reference run directory (sealed S0)",
  "\u53EF\u5199\u4EFB\u52A1\u6839\u76EE\u5F55": "Writable task root",
  "\u68C0\u6D4B\u73AF\u5883": "Check environment",
  "\u53EA\u8BFB\u68C0\u6D4B\uFF0C\u4E0D\u5207\u6362\u670D\u52A1\u5668": "Read-only check. No server switch.",
  "\u67E5\u770B\u516C\u5F00\u7ECF\u9A8C": "View public knowledge",
  "\u8F6F\u94FE\u63A5\u793A\u4F8B": "Symlink examples",
  "\u6E90\u7801\u5BFC\u5165\u76EE\u5F55\uFF1A": "Source import directory: ",
  "\u8F6F\u94FE\u63A5\uFF1A": "Symlink: ",
  "\u6307\u5411\uFF1A": "Target: ",
  "\u6388\u6743\u6B64\u8DEF\u5F84\u5E76\u91CD\u65B0\u68C0\u6D4B": "Approve path and check again",
  "GPU \xB7 \u7A7A\u95F2 / \u603B\u663E\u5B58": "GPU \xB7 Free / total memory",
  "\u8FD0\u884C\u4E2D\u7684 SGLang \u670D\u52A1": "Running SGLang services",
  "\u8FDC\u7AEF\u4EC5\u5199\u5165 ~/.agh/paa/\uFF0C\u521B\u5EFA\u9694\u79BB\u7684 venv\uFF0C\u90E8\u7F72\u968F\u63D2\u4EF6\u7248\u672C\u53D1\u5E03\u7684 PAA \u9A71\u52A8\u3001\u8FD0\u884C\u5668\u548C\u516C\u5F00\u7ECF\u9A8C\u76EE\u5F55\u3002\u4E0D\u4F1A\u4FEE\u6539\u5168\u5C40 pip \u73AF\u5883\u6216\u73B0\u6709\u670D\u52A1\uFF0C\u4E5F\u4E0D\u5B89\u88C5 GPU \u9A71\u52A8\u3001CUDA \u6216 SGLang\u3002": "Setup writes only to ~/.agh/paa/ on the server. It creates an isolated venv and installs the PAA drivers, runner and public knowledge directory bundled with this plugin version. It leaves global pip settings and existing services untouched and does not install GPU drivers, CUDA or SGLang.",
  "\u521D\u59CB\u5316\u5E76\u4F7F\u7528": "Initialize and use",
  "\u8FDB\u5165\u53C2\u6570\u8C03\u4F18": "Open parameter tuning",
  // Local key and remote path validation
  "\u8BF7\u8F93\u5165 Windows \u4E3B\u673A\u4E0A\u7684\u5B8C\u6574\u76D8\u7B26\u8DEF\u5F84\uFF0C\u4E0D\u652F\u6301\u76F8\u5BF9\u8DEF\u5F84\u3001\u7F51\u7EDC\u5171\u4EAB\u6216\u8BBE\u5907\u540D\u3002": "Enter a full path with a drive letter on the Windows host. Relative paths, network shares and device names are not supported.",
  "\u8BF7\u5728 Windows \u4E3B\u673A\u5B89\u88C5 OpenSSH \u5BA2\u6237\u7AEF\u3002\u7528\u8FD0\u884C AGH \u7684\u8D26\u6237\u6838\u5BF9 Linux \u670D\u52A1\u5668\u6307\u7EB9\uFF0C\u5199\u5165 %USERPROFILE%\\.ssh\\known_hosts\uFF0C\u786E\u4FDD\u53EF\u514D\u4EA4\u4E92\u767B\u5F55\u3002": "Install the OpenSSH client on the Windows host. As the account running AGH, verify the Linux server\u2019s fingerprint, add its host key to %USERPROFILE%\\.ssh\\known_hosts and make sure you can sign in without prompts.",
  "\u8BF7\u8F93\u5165 AGH \u4E3B\u673A\u4E0A\u4EE5 / \u5F00\u5934\u7684\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4E0D\u542B\u53CD\u659C\u7EBF\u3001\u91CD\u590D\u5206\u9694\u7B26\u6216\u76F8\u5BF9\u8DEF\u5F84\u6BB5\u3002": "Enter an absolute path on the AGH host starting with /. Do not use backslashes, repeated separators or relative path segments.",
  "\u8BF7\u5728 AGH \u4E3B\u673A\u4E0A\u7528\u8FD0\u884C AGH \u7684\u8D26\u6237\u6838\u5BF9 Linux \u670D\u52A1\u5668\u6307\u7EB9\uFF0C\u5199\u5165 ~/.ssh/known_hosts\uFF0C\u786E\u4FDD\u53EF\u514D\u4EA4\u4E92\u767B\u5F55\u3002": "On the AGH host, use the account running AGH to verify the Linux server\u2019s fingerprint, add its host key to ~/.ssh/known_hosts and make sure you can sign in without prompts.",
  "\u8BF7\u53EA\u586B\u5199\u79C1\u94A5\u6587\u4EF6\u8DEF\u5F84\uFF0C\u4E0D\u8981\u7C98\u8D34\u79C1\u94A5\u3002": "Enter only the path to the private key file. Do not paste the key.",
  "\u79C1\u94A5\u8DEF\u5F84\u4E0D\u80FD\u8D85\u8FC7 512 \u4E2A\u5B57\u7B26\u3002": "The private key path cannot exceed 512 characters.",
  "\u8BF7\u586B\u5199\u89C4\u8303\u7684 Linux \u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4E0D\u542B\u53CD\u659C\u7EBF\u3001\u91CD\u590D\u5206\u9694\u7B26\u6216\u76F8\u5BF9\u8DEF\u5F84\u6BB5\u3002": "Enter an absolute Linux path without backslashes, repeated separators or relative path segments.",
  "\u8BF7\u586B\u5199\u89C4\u8303\u7684\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4E0D\u542B\u53CD\u659C\u7EBF\u3001\u91CD\u590D\u5206\u9694\u7B26\u6216\u76F8\u5BF9\u8DEF\u5F84\u6BB5\u3002": "Enter an absolute path without backslashes, repeated separators or relative path segments.",
  "\u8BF7\u8F93\u5165\u4E3B\u673A\u540D\u6216 IP\uFF0C\u4E0D\u542B\u7528\u6237\u540D\u3001\u534F\u8BAE\u3001\u7AEF\u53E3\u6216\u65B9\u62EC\u53F7\u3002": "Enter a hostname or IP address without a username, protocol, port or square brackets.",
  "\u8BF7\u8F93\u5165\u6709\u6548\u7684 SSH \u7528\u6237\u540D\u3002": "Enter a valid SSH username.",
  "\u4EFB\u52A1\u6839\u76EE\u5F55\u4E0E\u53C2\u8003\u5B9E\u9A8C\u76EE\u5F55\u5FC5\u987B\u4E0D\u540C\u3002": "The task root and reference run directory must be different.",
  // Connection and inspection state
  "\u901A\u8FC7": "Passed",
  "\u672A\u901A\u8FC7": "Failed",
  "\u6E90\u7801\u68C0\u6D4B\u901A\u8FC7 \xB7 {0} \u4E2A\u8F6F\u94FE\u63A5\u5DF2\u7EB3\u5165\u5B8C\u6574\u6027\u6821\u9A8C": "Source check passed \xB7 Symlinks included in the integrity check: {0}",
  "\u5305\u5185\u6587\u4EF6 {0} \xB7 \u5305\u5185\u76EE\u5F55 {1} \xB7 \u4ED3\u5E93\u5185\u5176\u4ED6\u8DEF\u5F84 {2} \xB7 \u4ED3\u5E93\u5916 {3}": "Files in package: {0} \xB7 Directories in package: {1} \xB7 Other paths in repository: {2} \xB7 Outside repository: {3}",
  "\u5305\u5185\u6587\u4EF6 \xB7": "File in package \xB7",
  "\u5305\u5185\u76EE\u5F55 \xB7": "Directory in package \xB7",
  "\u4ED3\u5E93\u5185\u6587\u4EF6 \xB7": "File in repository \xB7",
  "\u4ED3\u5E93\u5185\u76EE\u5F55 \xB7": "Directory in repository \xB7",
  "\u4ED3\u5E93\u5916\u6587\u4EF6 \xB7": "External file \xB7",
  "\u4ED3\u5E93\u5916\u76EE\u5F55 \xB7": "External directory \xB7",
  "S0 \u5DF2\u5C01\u5B58\uFF0C\u7AD9\u70B9\u4E0E\u53C2\u8003\u5B9E\u9A8C\u5DF2\u4FDD\u5B58\u3002\u53EF\u76F4\u63A5\u9009\u62E9\u5B9E\u9A8C\u8D44\u6E90\u3002": "S0 sealed. The site and reference run are saved. You can select experiment resources now.",
  "\u5DF2\u6682\u505C\u8FDC\u7A0B\u8BBF\u95EE\u3002\u91CD\u65B0\u8FDE\u63A5\u53EA\u8BFB\u6821\u9A8C\u73AF\u5883\uFF0C\u4E0D\u4F1A\u91CD\u65B0\u90E8\u7F72\u3002": "Remote access is paused. Reconnecting checks the environment without making changes or redeploying.",
  "SSH \u6309\u9700\u8FDE\u63A5\uFF0C\u65AD\u5F00\u540E\u4FDD\u7559\u914D\u7F6E\u3002": "SSH connects on demand. Settings are kept when you disconnect.",
  "\u4F7F\u7528\u542F\u52A8\u73AF\u5883\u4E2D\u7684 SSH\u3002": "Using SSH from the startup environment.",
  "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u6216\u53EA\u8BFB\u6821\u9A8C\u5DF2\u4FDD\u5B58\u7684\u670D\u52A1\u5668\u2026": "Waiting for approval or running a read-only check on the saved server\u2026",
  "\u8BF7\u5728 AGH \u4E2D\u6838\u5BF9\u5E76\u6279\u51C6\u64CD\u4F5C\u3002": "Review and approve this action in AGH.",
  "\u5DF2\u5220\u9664 SSH \u914D\u7F6E\u3002\u53EF\u91CD\u65B0\u914D\u7F6E\u670D\u52A1\u5668\uFF0C\u6216\u5728\u9AD8\u7EA7\u624B\u52A8\u914D\u7F6E\u4E2D\u9009\u62E9\u7EE7\u627F\u542F\u52A8\u73AF\u5883\u3002": "SSH settings deleted. Set up the server again or choose Use startup environment in Advanced manual setup.",
  "\u5DF2\u65AD\u5F00\u8FDE\u63A5\uFF0C\u670D\u52A1\u5668\u914D\u7F6E\u5DF2\u4FDD\u7559\u3002": "Disconnected. Server settings kept.",
  "SSH \u68C0\u6D4B\u901A\u8FC7\uFF0C\u5DE5\u4F5C\u533A\u5F85\u521D\u59CB\u5316\u3002": "SSH check passed. The workspace still needs initialization.",
  "\u91CD\u65B0\u8FDE\u63A5\u6210\u529F\uFF0C\u5DF2\u6062\u590D\u4F7F\u7528\u4FDD\u5B58\u7684\u914D\u7F6E\u3002": "Reconnected using the saved settings.",
  "\u8349\u7A3F": "Draft",
  "\u7F16\u8F91\u4E2D": "Editing",
  "\u5DF2\u4FDD\u7559": "Kept",
  "\u5DF2\u4FDD\u5B58": "Saved",
  "\u5F85\u586B\u5199": "Not set",
  "\u9700\u5904\u7406": "Needs attention",
  "\u5DF2\u68C0\u6D4B": "Checked",
  "\u5DF2\u5C31\u7EEA": "Ready",
  "\u5DF2\u542F\u7528": "Enabled",
  "\u9ED8\u8BA4\u7528\u6237": "Default user",
  "\u7AEF\u53E3 {0}": "Port {0}",
  "\u4F7F\u7528\u542F\u52A8\u73AF\u5883": "Using startup environment",
  "\u8FDE\u63A5 SGLang \u670D\u52A1\u5668": "Connect to an SGLang server",
  "\u7248\u672C {0}": "Version {0}",
  "\u8BF7\u5148\u91CD\u65B0\u8FDE\u63A5\u670D\u52A1\u5668\u3002": "Reconnect to the server first.",
  "\u8BF7\u5148\u68C0\u6D4B\u73AF\u5883\u3002": "Check the environment first.",
  "\u8BF7\u5148\u521D\u59CB\u5316\u5E76\u4F7F\u7528\u6B64\u73AF\u5883\u3002": "Initialize and use this environment first.",
  "\u8BF7\u5148\u5904\u7406\u4E0A\u65B9\u7684\u6E90\u7801\u8F6F\u94FE\u63A5\u95EE\u9898\uFF0C\u518D\u91CD\u65B0\u68C0\u6D4B\u3002": "Resolve the source symlink issue above, then check again.",
  "\u65E0\u6CD5\u786E\u8BA4\u6307\u5B9A\u6E90\u7801\u6216 Python\uFF0C\u8BF7\u6838\u5BF9\u8DEF\u5F84\u540E\u91CD\u65B0\u68C0\u6D4B\u3002": "Could not verify the specified source or Python. Review the paths and check again.",
  "\u5DF2\u751F\u6548\uFF0C\u53EF\u91CD\u65B0\u521D\u59CB\u5316\u3002": "Active. You can initialize again.",
  "\u5B8C\u6210\u540E\u5C06\u4FDD\u5B58\u914D\u7F6E\u5E76\u5207\u6362\u5230\u6B64\u670D\u52A1\u5668\u3002": "When initialization finishes, the settings will be saved and this server will become active.",
  "\u586B\u5165\u8DEF\u5F84": "Use path",
  "\u5DF2\u586B\u5165\u68C0\u6D4B\u5230\u7684\u8DEF\u5F84\uFF0C\u8BF7\u91CD\u65B0\u68C0\u6D4B\u73AF\u5883\u3002": "Detected paths filled in. Check the environment again.",
  "\u4ED3\u5E93\u5916\u5171\u4EAB\u6E90\u7801 \xB7 \u7B49\u5F85\u6388\u6743": "Shared source outside the repository \xB7 Awaiting approval",
  "\u6E90\u7801\u68C0\u6D4B\u672A\u901A\u8FC7": "Source check failed",
  "\u8BF7\u4FEE\u590D\u8F6F\u94FE\u63A5\u6216\u9009\u62E9\u5176\u4ED6\u6E90\u7801\u76EE\u5F55\u540E\u91CD\u65B0\u68C0\u6D4B\u3002": "Fix the symlink or choose another source directory, then check again.",
  "\u65E0\u6CD5\u6388\u6743\u8BE5\u8DEF\u5F84\uFF0C\u8BF7\u4F7F\u7528\u89C4\u8303\u7684 Linux \u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u6BCF\u6761\u4E0D\u8D85\u8FC7 512 \u4E2A\u5B57\u7B26\u3002": "Cannot approve this path. Use absolute Linux paths of up to 512 characters each.",
  "\u6E90\u7801\u8DEF\u5F84\u6216\u6388\u6743\u4FE1\u606F\u5DF2\u53D8\u5316\uFF0C\u8BF7\u6E05\u9664\u8349\u7A3F\u6388\u6743\u540E\u91CD\u65B0\u68C0\u6D4B\u3002": "The source path or approval has changed. Clear draft approvals and check again.",
  "\u4ED3\u5E93\u5916\u8DEF\u5F84\u6700\u591A\u6388\u6743 8 \u6761\uFF0C\u603B\u957F\u4E0D\u8D85\u8FC7 2048 \u4E2A\u5B57\u7B26\u3002\u8BF7\u6574\u7406\u5171\u4EAB\u6E90\u7801\u540E\u91CD\u65B0\u68C0\u6D4B\u3002": "You can approve up to 8 external paths totaling at most 2,048 characters. Reorganize the shared source and check again.",
  "\u5C1A\u672A\u8BFB\u53D6\u6B64\u76EE\u6807\u3002\u6388\u6743\u540E\u5C06\u8BFB\u53D6\u8BE5\u6587\u4EF6\u6216\u76EE\u5F55\u5185\u5BB9\uFF0C\u8C03\u4F18\u4E0E L3 \u5192\u70DF\u53EF\u80FD\u6267\u884C\u5176\u4E2D\u7684\u4EE3\u7801\u3002\u4EC5\u5728\u4FE1\u4EFB\u6B64\u8DEF\u5F84\u65F6\u6388\u6743\uFF0C\u521D\u59CB\u5316\u540E\u5C06\u4FDD\u5B58\u6388\u6743\u3002": "This target has not been read yet. Approval allows its contents to be read, and tuning and L3 smoke tests may run its code. Approve only trusted paths. Approval is saved on initialization.",
  "\u672A\u8BC6\u522B\u7248\u672C": "Unknown version",
  "\u672A\u8BC6\u522B": "Not identified",
  "\u672A\u9009\u62E9": "Not selected",
  "\u53EF\u7F16\u8F91\u5B89\u88C5\uFF08editable\uFF09\uFF1A": "Editable install: ",
  "\u6E90\u7801\uFF08source\uFF09\uFF1A": "Source: ",
  "Python \u5BFC\u5165\u76EE\u5F55\uFF1A": "Python import directory: ",
  "\u53EF\u8C03\u4F18": "Ready for tuning",
  "\u6682\u4E0D\u53EF\u8C03\u4F18": "Not ready for tuning",
  "\u5360\u7528\u4E2D": "In use",
  "\u7A7A\u95F2": "Idle",
  "\u672A\u77E5\u6A21\u578B": "Unknown model",
  "\u672A\u77E5": "Unknown",
  "TP \u672A\u77E5": "TP unknown",
  "\u672A\u8BC6\u522B Python": "Python not identified",
  "\u91CF\u5316\u672A\u77E5": "Unknown quantization",
  "\u53EF\u9009": "Available",
  "\u4E0D\u53EF\u7528": "Unavailable",
  "\u90E8\u7F72\u68C0\u67E5\u901A\u8FC7": "Deployment check passed",
  "\u672A\u90E8\u7F72\u6216\u9700\u4FEE\u590D": "Not deployed or needs repair",
  "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u6216\u521D\u59CB\u5316\u5DE5\u4F5C\u533A\u2026": "Waiting for approval or initializing the workspace\u2026",
  "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u6216\u68C0\u6D4B\u670D\u52A1\u5668\u73AF\u5883\u2026": "Waiting for approval or checking the server environment\u2026",
  "\u6E90\u7801\u68C0\u6D4B\u672A\u901A\u8FC7\uFF0C\u8BF7\u67E5\u770B\u8F6F\u94FE\u63A5\u8BE6\u60C5\u3002": "Source check failed. See the symlink details.",
  "\u914D\u7F6E\u5DF2\u4FDD\u5B58\uFF0C\u8BF7\u67E5\u770B\u90E8\u7F72\u68C0\u67E5\u4E0E\u8C03\u4F18\u6761\u4EF6\u3002": "Settings saved. Review the deployment checks and tuning requirements.",
  "\u68C0\u6D4B\u5B8C\u6210\uFF0C\u8BF7\u6838\u5BF9\u8DEF\u5F84\u4E0E\u68C0\u67E5\u7ED3\u679C\u3002": "Check complete. Review the paths and results.",
  "\u8BF7\u6C42\u5931\u8D25\u3002": "Request failed.",
  "{0} \u8BF7\u91CD\u65B0\u68C0\u6D4B\u540E\u518D\u521D\u59CB\u5316\u3002": "{t0} Check the environment again before initializing.",
  "\u6B63\u5728\u6838\u5BF9\u672C\u673A\u4EFB\u52A1\u548C\u8FDC\u7AEF\u5DE5\u4F5C\u533A\u2026": "Checking local tasks and the remote workspace\u2026",
  "\u4EFB\u52A1\u8FD0\u884C\u4E2D\uFF0C\u8BF7\u6682\u7F13\u5347\u7EA7\u63D2\u4EF6\u3002\u5148\u6682\u505C\u5B9E\u9A8C\u6216\u7B49\u5F85\u4EFB\u52A1\u7ED3\u675F\u3002": "Tasks are running. Pause the experiment or wait for tasks to finish before upgrading the plugin.",
  "\u622A\u81F3 {0}\uFF0C\u5F53\u524D\u5DE5\u4F5C\u533A\u672A\u68C0\u6D4B\u5230\u8FD0\u884C\u4E2D\u7684\u4EFB\u52A1\u3002\u5347\u7EA7\u524D\u8BF7\u52FF\u542F\u52A8\u65B0\u4EFB\u52A1\u3002": "No tasks were running in this workspace as of {t0}. Do not start new tasks before upgrading.",
  "\u672A\u80FD\u786E\u8BA4\u662F\u5426\u7A7A\u95F2\uFF0C\u8BF7\u6682\u7F13\u5347\u7EA7\u3002{0}": "Could not confirm that the workspace is idle. Wait before upgrading. {t0}",
  "\u914D\u7F6E\u5DF2\u4FEE\u6539\uFF0C\u8BF7\u91CD\u65B0\u68C0\u6D4B\u3002": "Settings changed. Check again.",
  "\u5DF2\u6E05\u9664\u8349\u7A3F\u4E2D\u7684\u4ED3\u5E93\u5916\u8DEF\u5F84\u6388\u6743\uFF0C\u8BF7\u91CD\u65B0\u68C0\u6D4B\u3002": "External path approvals cleared from the draft. Check again.",
  "\u5DF2\u6062\u590D\u5F53\u524D\u914D\u7F6E\uFF0C\u8BF7\u91CD\u65B0\u68C0\u6D4B\u3002": "Active settings restored. Check again.",
  "\u751F\u6548\u914D\u7F6E\u5DF2\u66F4\u6539\uFF0C\u5DF2\u4FDD\u7559\u8349\u7A3F\u3002\u8BF7\u6838\u5BF9\u76EE\u6807\u670D\u52A1\u5668\u540E\u91CD\u65B0\u68C0\u6D4B\u3002": "Active settings changed. Your draft is preserved. Verify the target server and check again.",
  "\u6709\u672A\u751F\u6548\u7684\u8349\u7A3F\u3002\u8BF7\u6062\u590D\u751F\u6548\u914D\u7F6E\uFF0C\u6216\u68C0\u6D4B\u5E76\u521D\u59CB\u5316\u8349\u7A3F\u540E\u518D\u6253\u5F00 L3 \u5411\u5BFC\u3002": "You have an inactive draft. Restore the active settings or check and initialize the draft before opening the L3 wizard.",
  "\u5F53\u524D\u68C0\u6D4B\u7ED3\u679C\u4E0E\u5DE5\u4F5C\u533A\u4E0D\u4E00\u81F4\uFF0C\u8BF7\u5148\u91CD\u65B0\u68C0\u6D4B\u670D\u52A1\u5668\u73AF\u5883\u3002": "The check results do not match the workspace. Check the server environment again first.",
  // Manual setup
  "\u5148\u6D4B\u8BD5 SSH \u8FDE\u63A5\uFF0C\u518D\u68C0\u67E5\u5B9E\u9A8C\u73AF\u5883\u3002\u4FDD\u5B58\u540E\uFF0C\u5DE5\u4F5C\u53F0\u624D\u4F1A\u5207\u6362\u670D\u52A1\u5668\u3002": "Test the SSH connection, then check the experiment environment. The workbench switches servers only after you save.",
  "\u91CD\u65B0\u52A0\u8F7D\u914D\u7F6E": "Reload settings",
  "\u5F53\u524D\u751F\u6548": "Active settings",
  "\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883 \u2192 L3 \u667A\u80FD\u52A9\u624B\u300D\u53EF\u590D\u7528 AGH \u5DF2\u6709\u6A21\u578B\u8D26\u6237\uFF0C\u6216\u660E\u786E\u9009\u62E9 OpenCode \u517C\u5BB9\u6A21\u5F0F\u3002\u52A9\u624B\u914D\u7F6E\u4E0E SSH \u8FDE\u63A5\u5206\u5F00\u4FDD\u5B58\u3002": "Under Server setup \u2192 L3 assistant, use an existing AGH model account or choose OpenCode compatibility mode. Assistant and SSH settings are saved separately.",
  "\u8FDE\u63A5\u65B9\u5F0F": "Connection method",
  "\u653E\u5F03\u4FEE\u6539": "Discard changes",
  "\u8FDC\u7A0B SSH": "Remote SSH",
  "\u7EE7\u627F\u542F\u52A8\u73AF\u5883": "Use startup environment",
  "\u4FDD\u5B58\u5C06\u79FB\u9664\u5DE5\u4F5C\u53F0\u7684 SSH \u914D\u7F6E\uFF0C\u6062\u590D AGH \u542F\u52A8\u65F6\u7684 PAA \u73AF\u5883\u53D8\u91CF\u3002\u82E5\u542F\u52A8\u73AF\u5883\u672A\u6307\u5B9A SSH\uFF0C\u5C06\u4F7F\u7528\u672C\u673A\u73AF\u5883\u3002\u6B64\u5904\u4E0D\u80FD\u6307\u5B9A\u672C\u5730\u6267\u884C\u547D\u4EE4\u3002": "Saving removes the workbench SSH settings and restores the PAA environment variables from AGH startup. If SSH was not configured at startup, the local environment is used. Local commands cannot be specified here.",
  "1 \xB7 \u8FDE\u63A5 GPU \u670D\u52A1\u5668": "1 \xB7 Connect to the GPU server",
  "\u7528\u6237\u540D\uFF08\u9009\u586B\uFF09": "Username (optional)",
  "\u4F7F\u7528 SSH \u9ED8\u8BA4\u7528\u6237": "Use default SSH user",
  "\u79C1\u94A5\u8DEF\u5F84\uFF08\u9009\u586B\uFF09": "Private key path (optional)",
  "\u53EA\u586B\u5199 AGH \u4E3B\u673A\u4E0A\u7684\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4E0D\u4E0A\u4F20\u79C1\u94A5\u3002\u4E0D\u8981\u7C98\u8D34\u5BC6\u7801\u6216\u5BC6\u94A5\u5185\u5BB9\u3002\u7559\u7A7A\u65F6\u4F7F\u7528\u9ED8\u8BA4 SSH \u914D\u7F6E\u6216 SSH Agent\u3002": "Enter only the absolute path on the AGH host. The private key is not uploaded. Do not paste passwords or keys. Leave blank to use the default SSH settings or SSH agent.",
  "\u6D4B\u8BD5\u8FDE\u63A5": "Test connection",
  "2 \xB7 \u914D\u7F6E\u8FDC\u7A0B\u5B9E\u9A8C\u73AF\u5883": "2 \xB7 Set up the remote experiment environment",
  "\u4EE5\u4E0B\u5747\u4E3A\u8FDC\u7A0B Linux \u670D\u52A1\u5668\u4E0A\u4EE5 / \u5F00\u5934\u7684\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4E0D\u652F\u6301 ~ \u6216\u73AF\u5883\u53D8\u91CF\u3002\u76EE\u5F55\u793A\u4F8B\u4EC5\u4F9B\u53C2\u8003\u3002": "Use absolute paths starting with / on the remote Linux server. Do not use ~ or environment variables. The example directories are for reference only.",
  "\u5B9E\u9A8C\u9A71\u52A8\u5165\u53E3": "Experiment driver entry point",
  "\u8BF7\u8F93\u5165\u4EE5 /source-override-code/bin/run.py \u7ED3\u5C3E\u7684\u7EDD\u5BF9\u8DEF\u5F84": "Enter an absolute path ending in /source-override-code/bin/run.py",
  "\u4EFB\u52A1\u6839\u76EE\u5F55\uFF08\u53EF\u5199\uFF09": "Task root (writable)",
  "\u8FDC\u7AEF\u9700\u9884\u88C5 Linux\u3001Python 3.12\u3001Git\u3001NVIDIA \u9A71\u52A8\u3001CUDA\u3001PyTorch\u3001SGLang \u6E90\u7801\u548C Nsight Systems\uFF0C\u5E76\u51C6\u5907\u4E24\u5957\u5B9E\u9A8C\u9A71\u52A8\u3001\u6A21\u578B\u6743\u91CD\u3001\u5206\u8BCD\u5668\u4E0E\u8BC4\u6D4B\u6570\u636E\u3002\u8BF7\u4FDD\u7559 PAA \u968F\u9644\u7684\u516C\u5F00\u7ECF\u9A8C\u76EE\u5F55\uFF0CL3 \u4F1A\u79BB\u7EBF\u68C0\u7D22\u5176\u4E2D\u7684\u7ECF\u9A8C\u4EE5\u751F\u6210\u5019\u9009\u65B9\u6848\u3002": "The server needs Linux, Python 3.12, Git, NVIDIA drivers, CUDA, PyTorch, SGLang source and Nsight Systems. Prepare both experiment drivers, model weights, a tokenizer and evaluation data. Keep the public knowledge directory bundled with PAA so L3 can search it offline to generate candidates.",
  "OpenCode \u5728 SSH \u4E0A\u4EC5\u652F\u6301\u590D\u6838\u3002\u65B0\u5EFA\u6DF1\u5EA6\u4F18\u5316\u5B9E\u9A8C\u8BF7\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883\u300D\u521D\u59CB\u5316\u6258\u7BA1 SSH \u5DE5\u4F5C\u533A\u3001\u542F\u7528 L3 \u5E76\u914D\u7F6E AGH \u6A21\u578B\u3002": "Over SSH, OpenCode supports review only. To create a deep optimization experiment, go to Server setup, initialize a managed SSH workspace, enable L3 and set up an AGH model.",
  "\u68C0\u67E5\u73AF\u5883": "Check environment",
  "\u4FDD\u5B58\u914D\u7F6E": "Save settings",
  "\u5207\u6362\u524D\u8BF7\u5148\u7ED3\u675F\u6B63\u5728\u8FD0\u884C\u7684\u4EFB\u52A1\u3002\u6D4B\u8BD5\u548C\u68C0\u67E5\u4E0D\u4F1A\u4FDD\u5B58\u4FEE\u6539\u3002": "Finish running tasks before switching. Tests and checks do not save changes.",
  "\u67E5\u770B GPU \u8D44\u6E90": "View GPUs",
  "\u6B63\u5728\u8BFB\u53D6\u5F53\u524D\u914D\u7F6E\u2026": "Loading active settings\u2026",
  "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u6216\u6D4B\u8BD5 SSH \u8FDE\u63A5\u2026": "Waiting for approval or testing the SSH connection\u2026",
  "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u6216\u68C0\u67E5\u8FDC\u7A0B\u73AF\u5883\u2026": "Waiting for approval or checking the remote environment\u2026",
  "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u6216\u4FDD\u5B58\u914D\u7F6E\u2026": "Waiting for approval or saving settings\u2026",
  "\u672A\u6536\u5230\u68C0\u67E5\u7ED3\u679C\uFF0C\u8BF7\u91CD\u8BD5\u3002": "No check results received. Try again.",
  "\u672C\u673A": "Local host",
  "\u5C1A\u672A\u8BFB\u53D6\u914D\u7F6E": "Settings not loaded yet",
  "\u672A\u914D\u7F6E SSH \xB7 \u672A\u7EE7\u627F\u542F\u52A8\u73AF\u5883": "SSH not set up \xB7 Startup environment not in use",
  "\u5C1A\u672A\u914D\u7F6E\u5B8C\u6574": "Setup incomplete",
  "\u4EFB\u52A1\u76EE\u5F55\uFF1A": "Task directory: ",
  "AGH \u4E3B\u673A": "AGH host",
  "\u914D\u7F6E\u5DF2\u53D8\u5316": "Settings changed",
  "\u8349\u7A3F \xB7 \u672A\u4FDD\u5B58": "Draft \xB7 Unsaved",
  "\u5C1A\u672A\u914D\u7F6E": "Not set up",
  "\u4E0E\u751F\u6548\u914D\u7F6E\u4E00\u81F4": "Matches active settings",
  "\u653E\u5F03\u8349\u7A3F\u5E76\u91CD\u65B0\u52A0\u8F7D": "Discard draft and reload",
  "\u6062\u590D\u542F\u52A8\u73AF\u5883": "Restore startup environment",
  "\u5DF2\u91CD\u65B0\u52A0\u8F7D\u5F53\u524D\u914D\u7F6E\u3002": "Active settings reloaded.",
  "\u914D\u7F6E\u5DF2\u4FDD\u5B58\u5E76\u751F\u6548\u3002": "Settings saved and applied.",
  "\u8BF7\u6C42\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5\u3002": "Request failed. Try again.",
  "\u8BF7\u6C42\u8D85\u65F6\u3002\u8BF7\u91CD\u65B0\u52A0\u8F7D\u914D\u7F6E\uFF0C\u786E\u8BA4\u4FDD\u5B58\u662F\u5426\u751F\u6548\u3002": "Request timed out. Reload settings to check whether your changes were saved.",
  "\u8BF7\u6C42\u8D85\u65F6\u3002\u8BF7\u68C0\u67E5\u8FDE\u63A5\u6216\u6388\u6743\u540E\u91CD\u8BD5\u3002": "Request timed out. Check the connection or permissions and try again.",
  "\u751F\u6548\u914D\u7F6E\u5DF2\u66F4\u6539\u3002\u8BF7\u5148\u8BB0\u5F55\u9700\u8981\u4FDD\u7559\u7684\u8349\u7A3F\u5185\u5BB9\uFF0C\u518D\u91CD\u65B0\u52A0\u8F7D\u914D\u7F6E\u3002": "Active settings changed. Copy any draft values you want to keep before reloading settings.",
  // L3 setup wizard and S0 run
  "L3 \u73AF\u5883\u521D\u59CB\u5316\u5411\u5BFC": "L3 setup wizard",
  "\u5237\u65B0\u72B6\u6001\u4E0E\u8D44\u6E90": "Refresh status and resources",
  "\u5728\u670D\u52A1\u5668\u51C6\u5907\u5E72\u51C0\u7684\u5B98\u65B9 SGLang v0.5.22 Git \u6E90\u7801\uFF08baa9befa3815\uFF09\u3001\u5BF9\u5E94\u865A\u62DF\u73AF\u5883\u548C Nsight Systems\uFF08nsys\uFF09\u3002\u82E5\u672A\u56FA\u5B9A\u6E90\u7801\u6216\u89E3\u91CA\u5668\uFF0C\u8BF7\u56DE\u5230\u7B2C 1 \u6B65\u586B\u5199\u6E90\u7801\u76EE\u5F55\u548C\u865A\u62DF\u73AF\u5883\u7684 bin/python\uFF0C\u91CD\u65B0\u68C0\u6D4B\u5E76\u521D\u59CB\u5316\u3002\u5411\u5BFC\u4E0D\u4F1A\u5B89\u88C5\u4F9D\u8D56\u3002": "On the server, prepare a clean Git checkout of official SGLang v0.5.22 (baa9befa3815), its virtual environment and Nsight Systems (nsys). If the source or interpreter is not pinned, return to step 1, enter the source directory and the virtual environment\u2019s bin/python, then check and initialize again. The wizard does not install dependencies.",
  "\u670D\u52A1\u5668\u6A21\u578B": "Server model",
  "\u5192\u70DF\u670D\u52A1\u7AEF\u53E3": "Smoke test port",
  "nsys \u53EF\u6267\u884C\u6587\u4EF6\uFF08\u9009\u586B\uFF09": "nsys executable (optional)",
  "\u7559\u7A7A\u81EA\u52A8\u67E5\u627E\uFF0C\u5982 /opt/nsight/bin/nsys": "Auto-detect or enter /opt/nsight/bin/nsys",
  "L3 \u56FA\u5B9A\u4F7F\u7528\u968F\u63D2\u4EF6\u63D0\u4F9B\u7684 GSM8K-1319 \u6807\u51C6\u9898\u96C6\u4E0E\u8BC4\u6D4B\u534F\u8BAE\uFF0C\u4E0D\u4F7F\u7528\u4E0A\u4F20\u7684\u4E1A\u52A1\u8BF7\u6C42\u3002": "L3 always uses the bundled GSM8K-1319 dataset and evaluation protocol, not uploaded production requests.",
  "\u5B9E\u9A8C\u663E\u5361": "Experiment GPUs",
  "\u5B9E\u9A8C\u663E\u5361 \xB7 \u4EC5\u4F7F\u7528\u52FE\u9009\u7684\u7A7A\u95F2\u5361": "Experiment GPUs \xB7 Only selected idle GPUs will be used",
  "\u540C\u6B65 GSM8K \u5E76\u68C0\u67E5\u4F9D\u8D56\u4E0E\u542F\u52A8\u53C2\u6570": "Sync GSM8K and check dependencies and launch arguments",
  "AGH \u5BA1\u6279\u540E\u901A\u8FC7 SSH \u540C\u6B65\u9898\u96C6\uFF0C\u6821\u9A8C\u540E\u590D\u7528\u5DF2\u6709\u526F\u672C\u3002\u5411\u5BFC\u4F1A\u4F18\u5148\u4ECE\u63A8\u7406\u865A\u62DF\u73AF\u5883\u7684 bin \u76EE\u5F55\u67E5\u627E\u5E76\u6267\u884C ninja --version\uFF0C\u627E\u4E0D\u5230\u53EF\u6267\u884C\u6587\u4EF6\u65F6\u518D\u67E5\u7CFB\u7EDF\u8DEF\u5F84\u3002\u8BF7\u4EC5\u4F7F\u7528\u53EF\u4FE1\u73AF\u5883\u3002\u6B64\u6B65\u4E0D\u542F\u52A8\u6A21\u578B\u3002": "After approval in AGH, the wizard syncs the dataset over SSH, reusing an existing copy if it passes verification. It runs ninja --version from the inference environment\u2019s bin directory, checking the system path only if the executable is missing. Use only a trusted environment. This step does not start the model.",
  "\u6838\u5BF9\u7AD9\u70B9\u4E0E\u542F\u52A8\u53C2\u6570": "Review site and launch arguments",
  "\u786E\u8BA4\u540E\u5C06\u5728\u8FDC\u7A0B\u5DE5\u4F5C\u533A\u751F\u6210 site.json\u3001\u51BB\u7ED3\u8BC4\u6D4B\u8F93\u5165\u5E76\u542F\u52A8\u4E34\u65F6 SGLang \u670D\u52A1\u3002\u5192\u70DF\u5360\u7528\u6240\u9009 GPU\uFF0C\u53D1\u9001 41 \u4E2A\u8BF7\u6C42\uFF0C\u4E0D\u662F\u5B8C\u6574 1319 \u9898\u8BC4\u6D4B\u3002\u901A\u8FC7\u540E\u4ECD\u9700\u5355\u72EC\u786E\u8BA4\u5C01\u5B58\u3002": "Once confirmed, the wizard creates site.json in the remote workspace, freezes the evaluation inputs and starts a temporary SGLang service. The smoke test uses the selected GPUs for 41 requests, not the full 1,319-question evaluation. After it passes, confirm separately to seal S0.",
  "\u91CD\u65B0\u9009\u62E9\u8D44\u6E90": "Reselect resources",
  "\u542F\u7528\u540E\u5C06\u66FF\u6362\u5F53\u524D L3 \u7AD9\u70B9\u4E0E\u53C2\u8003\u5B9E\u9A8C\uFF0C\u4E0D\u4F1A\u81EA\u52A8\u63D0\u4EA4\u6DF1\u5EA6\u5B9E\u9A8C\u3002\u5C01\u5B58 S0 \u65E0\u9700\u914D\u7F6E AI \u81EA\u52A8\u590D\u6838\u3002": "Enabling L3 replaces the current site and reference run. It does not submit a deep optimization experiment. Sealing S0 does not require automatic AI review.",
  "\u786E\u8BA4\u5C01\u5B58 S0 \u5E76\u542F\u7528 L3": "Seal S0 and enable L3",
  "\u5DF2\u65AD\u5F00\u8FDE\u63A5\u3002\u91CD\u65B0\u8FDE\u63A5\u540E\u53EF\u7EE7\u7EED\u4F7F\u7528\u5DE5\u4F5C\u533A\u3002": "Disconnected. Reconnect to keep using this workspace.",
  "\u8BF7\u5148\u68C0\u6D4B\u5E76\u521D\u59CB\u5316 SSH \u5DE5\u4F5C\u533A\uFF0C\u6216\u6062\u590D\u5DF2\u751F\u6548\u7684\u914D\u7F6E\u3002L1 / L2 \u65E0\u9700\u6B64\u6B65\u3002": "Check and initialize the SSH workspace first, or restore the active settings. L1 and L2 do not require this step.",
  "L3 \u5DF2\u542F\u7528 \xB7 \u5F53\u524D\u53C2\u8003\u5B9E\u9A8C\uFF1A": "L3 enabled \xB7 Current reference run: ",
  "\u9996\u6B21\u4F7F\u7528\u65E0\u9700\u624B\u5199\u7AD9\u70B9\u6587\u4EF6\u3002\u9009\u62E9\u6A21\u578B\u4E0E\u663E\u5361\uFF0C\u68C0\u67E5\u4F9D\u8D56\uFF0C\u786E\u8BA4\u5192\u70DF\u540E\u518D\u5C01\u5B58 S0\u3002\u5DF2\u6709\u4EFB\u52A1\u53EF\u6253\u5F00\u5411\u5BFC\u67E5\u770B\u8FDB\u5EA6\u3002": "No site file is needed for first-time setup. Select a model and GPUs, check dependencies, then confirm the smoke test before sealing S0. Open the wizard to see progress on an existing task.",
  "\u8BF7\u9009\u62E9\u6A21\u578B\u76EE\u5F55": "Select a model directory",
  "\u672A\u68C0\u6D4B\u5230\u53EF\u7528\u6A21\u578B": "No usable models detected",
  "\u7A7A\u95F2 {0} MiB": "{0} MiB free",
  "Python\uFF1A": "Python: ",
  "\u6E90\u7801\uFF1A": "Source: ",
  "\u672A\u627E\u5230\u5185\u7F6E GSM8K-1319\uFF0C\u8BF7\u68C0\u67E5\u63D2\u4EF6\u7248\u672C\u5E76\u5237\u65B0\u8D44\u6E90\u3002": "Bundled GSM8K-1319 not found. Check the plugin version and refresh resources.",
  "\u6CA1\u6709\u53EF\u7528\u6A21\u578B\uFF0C\u8BF7\u5728\u7B2C 1 \u6B65\u6307\u5B9A\u5305\u542B\u6743\u91CD\u548C\u5206\u8BCD\u5668\u7684\u89C4\u8303\u6A21\u578B\u76EE\u5F55\u5E76\u91CD\u65B0\u521D\u59CB\u5316\u3002": "No usable models. In step 1, specify a valid model directory containing weights and a tokenizer, then initialize again.",
  "\u6CA1\u6709\u7A7A\u95F2\u663E\u5361\uFF0C\u8BF7\u6838\u5BF9 nvidia-smi \u6216\u7B49\u5F85\u8D44\u6E90\u91CA\u653E\u540E\u5237\u65B0\u3002": "No idle GPUs. Check nvidia-smi or refresh when resources become available.",
  "\u8BF7\u6682\u7F13\u5347\u7EA7\u63D2\u4EF6": "Wait before upgrading the plugin",
  "\u8BF7\u6C42\u6570\uFF1A{0}": "Requests: {t0}",
  "\u96F6\u9519\u8BEF": "No errors",
  "\u9519\u8BEF\u68C0\u67E5\u672A\u901A\u8FC7": "Error check failed",
  "\u8F93\u51FA\u957F\u5EA6\u901A\u8FC7": "Output length check passed",
  "\u8F93\u51FA\u957F\u5EA6\u672A\u901A\u8FC7": "Output length check failed",
  "\u7AD9\u70B9\uFF1A": "Site: ",
  "\u53C2\u8003\u5B9E\u9A8C\uFF1A": "Reference run: ",
  "S0 SHA-256\uFF1A": "S0 SHA-256: ",
  "\u670D\u52A1\u5668\u65E5\u5FD7\uFF1A": "Server log: ",
  "\u6B63\u5728\u8BFB\u53D6 S0 \u72B6\u6001\u2026": "Loading S0 status\u2026",
  "\u6B63\u5728\u8BFB\u53D6\u670D\u52A1\u5668\u6A21\u578B\u4E0E\u663E\u5361\u5360\u7528\u2026": "Loading server models and GPU usage\u2026",
  "{0} \u8BF7\u5237\u65B0\u72B6\u6001\u4E0E\u8D44\u6E90\u3002": "{t0} Refresh status and resources.",
  "\u8BF7\u6309\u4E0B\u65B9\u68C0\u6D4B\u7ED3\u679C\u8865\u9F50\u4F9D\u8D56\uFF0C\u518D\u91CD\u65B0\u68C0\u67E5\u3002": "Install the missing dependencies listed below, then check again.",
  "\u6A21\u578B\uFF1A": "Model: ",
  "nsys\uFF1A": "nsys: ",
  "\u5185\u7F6E GSM8K-1319 \xB7 SHA-256\uFF1A": "Bundled GSM8K-1319 \xB7 SHA-256: ",
  "\u57FA\u51C6\uFF1A": "Benchmark: ",
  "\u542F\u52A8\u53C2\u6570\uFF1A": "Launch arguments: ",
  "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u3001\u540C\u6B65 GSM8K \u5E76\u68C0\u67E5\u4F9D\u8D56\uFF08\u542B\u6267\u884C ninja --version\uFF09\u2026": "Waiting for approval, syncing GSM8K and checking dependencies (including ninja --version)\u2026",
  "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u6216\u521B\u5EFA S0 \u4EFB\u52A1\u2026": "Waiting for approval or creating the S0 task\u2026",
  "\u6B63\u5728\u590D\u6838 S0\u3001\u5C01\u5B58\u5E76\u542F\u7528\u7AD9\u70B9\u2026": "Verifying and sealing S0, then enabling the site\u2026",
  "{0} \u8BF7\u5237\u65B0\u72B6\u6001\u4E0E\u8D44\u6E90\uFF0C\u6838\u5BF9\u4EFB\u52A1\u540E\u518D\u64CD\u4F5C\u3002": "{t0} Refresh status and resources, then verify the task before continuing.",
  "\u8BF7\u586B\u5199\u89C4\u8303\u7684 Linux \u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u672B\u5C3E\u4E0D\u52A0 /\u3002": "Enter an absolute Linux path without a trailing slash.",
  "\u590D\u6838\u73AF\u5883\u4E0E\u663E\u5361": "Checking environment and GPUs",
  "\u751F\u6210\u7AD9\u70B9\u548C\u8BC4\u6D4B\u8F93\u5165": "Creating site and evaluation inputs",
  "\u51BB\u7ED3\u8BC4\u6D4B\u534F\u8BAE": "Freezing evaluation protocol",
  "\u542F\u52A8 SGLang \u670D\u52A1": "Starting SGLang service",
  "\u6267\u884C 41 \u8BF7\u6C42\u5192\u70DF": "Running the 41-request smoke test",
  "\u6821\u9A8C S0 \u8BB0\u5F55": "Verifying S0 record",
  "S0 \u5931\u8D25": "S0 failed",
  "\u8BF7\u67E5\u770B\u539F\u56E0": "See details",
  "S0 \u6838\u9A8C\u4FE1\u606F\u4E0D\u5B8C\u6574\uFF0C\u65E0\u6CD5\u542F\u7528": "Cannot enable L3: S0 verification is incomplete",
  "\u5192\u70DF\u901A\u8FC7": "Smoke test passed",
  "\u7B49\u5F85\u786E\u8BA4\u5C01\u5B58": "Awaiting confirmation to seal S0",
  "S0 \u5DF2\u5C01\u5B58": "S0 sealed",
  "\u5C1A\u672A\u542F\u7528": "Not enabled yet",
  // Assistant engine, account selection and credentials
  "L3 \u667A\u80FD\u52A9\u624B": "L3 assistant",
  "\u65E0\u9700\u5148\u8FDE\u63A5 GPU \u670D\u52A1\u5668\u3002L1 / L2 \u8C03\u4F18\u548C S0 \u521D\u59CB\u5316\u4E0D\u9700\u8981\u667A\u80FD\u52A9\u624B\u3002\u5207\u6362\u5F15\u64CE\u987B\u660E\u786E\u4FDD\u5B58\uFF0C\u5931\u8D25\u65F6\u4E0D\u4F1A\u6539\u7528\u5176\u4ED6\u5F15\u64CE\u3002": "You do not need to connect to a GPU server first. L1/L2 tuning and S0 initialization do not require the assistant. Save explicitly to switch engines. Failures never trigger a switch to another engine.",
  "\u52A9\u624B\u5F15\u64CE": "Assistant engine",
  "AGH \u6A21\u578B\uFF08\u63A8\u8350\uFF09": "AGH model (recommended)",
  "OpenCode\uFF08\u517C\u5BB9\u6A21\u5F0F\uFF09": "OpenCode (compatibility mode)",
  "AGH \u6A21\u578B": "AGH model",
  "\u5237\u65B0\u5217\u8868": "Refresh list",
  "\u4EC5 AGH \u6240\u6709\u8005\u53EF\u67E5\u770B\u6A21\u578B\u5217\u8868\u3001\u6D4B\u8BD5\u548C\u4FDD\u5B58\u6A21\u578B\u6216\u5BA1\u6279\u81EA\u4E3B\u5F00\u53D1\u8865\u4E01\u3002": "Only the AGH owner can view the model list, test and save models, or approve patches for autonomous development.",
  "\u65E7\u7248\u9ED8\u8BA4\u6A21\u578B\u672A\u8BB0\u5F55\u5177\u4F53\u8D26\u6237\u3002\u6D4B\u8BD5\u5E76\u4FDD\u5B58\u5F53\u524D\u9ED8\u8BA4\u6A21\u578B\u540E\uFF0C\u65E7\u5B9E\u9A8C\u53EF\u5728\u539F\u7AD9\u70B9\u6309\u6B64\u6A21\u578B\u7EE7\u7EED\u3002": "The previous default model did not record an account. Test and save the current default model to resume earlier experiments with it on the original site.",
  "\u76F4\u63A5\u4F7F\u7528 AGH \u5DF2\u914D\u7F6E\u7684\u6A21\u578B\u8D26\u6237\uFF0C\u65E0\u9700\u586B\u5199\u5BC6\u94A5\u3002\u4FDD\u5B58\u540E\u56FA\u5B9A\u4F7F\u7528\u6240\u9009\u7EBF\u8DEF\u548C\u6A21\u578B\uFF0C\u4E0D\u8DDF\u968F AGH \u9ED8\u8BA4\u8BBE\u7F6E\u53D8\u5316\u3002": "Use a model account already set up in AGH. No key is needed. Saving pins the selected route and model, even if AGH defaults change.",
  "\u6D4B\u8BD5\u548C\u4FDD\u5B58\u90FD\u4F1A\u8C03\u7528\u6A21\u578B\uFF0C\u8D39\u7528\u8BB0\u5165 AGH \u8D26\u6237\u3002\u81EA\u52A8\u590D\u6838\u4F1A\u5411\u6240\u9009\u6A21\u578B\u53D1\u9001\u5B9E\u9A8C\u6458\u8981\u548C\u5019\u9009\u4FE1\u606F\uFF1B\u81EA\u4E3B\u5F00\u53D1\u9700\u5728\u65B0\u5EFA\u5B9E\u9A8C\u65F6\u53E6\u884C\u6388\u6743\u3002": "Testing and saving both call the model and charge your AGH account. Automatic review sends experiment summaries and candidate details to the selected model. Autonomous development requires separate approval when creating an experiment.",
  "\u6D4B\u8BD5\u6A21\u578B": "Test model",
  "\u6D4B\u8BD5\u5E76\u4FDD\u5B58": "Test and save",
  "OpenCode \u53EF\u5728\u540C\u673A Linux \u4E0A\u81EA\u4E3B\u5F00\u53D1\uFF1BSSH \u6A21\u5F0F\u4EC5\u652F\u6301\u590D\u6838\u3002SSH \u4E0A\u65B0\u5EFA\u6DF1\u5EA6\u4F18\u5316\u5B9E\u9A8C\u8BF7\u4F7F\u7528 AGH \u6A21\u578B\u3002\u5207\u6362\u5F15\u64CE\u4E0D\u4F1A\u6D4B\u8BD5\u6216\u4FEE\u6539\u5DF2\u4FDD\u5B58\u7684\u5BC6\u94A5\u3002": "OpenCode supports autonomous development on local Linux, but only review over SSH. Use an AGH model for new deep optimization experiments over SSH. Switching engines does not test or change saved keys.",
  "\u5207\u6362\u5230 OpenCode": "Switch to OpenCode",
  "\u5207\u6362\u540E\u53EF\u914D\u7F6E DeepSeek \u5BC6\u94A5\u3002": "You can set up a DeepSeek key after switching.",
  "\u6258\u7BA1 OpenCode \u56FA\u5B9A\u4F7F\u7528 DeepSeek \u7684": "Managed OpenCode always uses DeepSeek\u2019s",
  "\u3002\u9996\u6B21\u6D4B\u8BD5\u6216\u4FDD\u5B58\u5BC6\u94A5\u65F6\uFF0CAGH \u4F1A\u4ECE npm \u5B98\u65B9\u4ED3\u5E93\u4E0B\u8F7D OpenCode\uFF0C\u5B89\u88C5\u5230 AGH \u4E3B\u673A\u7684\u79C1\u6709\u76EE\u5F55\u3002": ". The first time you test or save a key, AGH downloads OpenCode from the official npm registry and installs it in a private directory on the AGH host.",
  "\u4FDD\u5B58\u524D\u4F1A\u81EA\u52A8\u6D4B\u8BD5\u8FDE\u63A5\uFF0C\u6BCF\u6B21\u6D4B\u8BD5\u90FD\u4F1A\u8C03\u7528\u6A21\u578B\uFF0C\u53EF\u80FD\u4EA7\u751F\u8D39\u7528\u3002\u81EA\u52A8\u590D\u6838\u4F1A\u5C06\u5B9E\u9A8C\u6458\u8981\u548C\u5019\u9009\u65B9\u6848\u4FE1\u606F\u53D1\u9001\u7ED9 DeepSeek\u3002SSH \u6A21\u5F0F\u4E0D\u5411 GPU \u670D\u52A1\u5668\u53D1\u9001\u5BC6\u94A5\u3002\u672C\u673A Linux \u81EA\u52A8\u5F00\u53D1\u8FD8\u53EF\u80FD\u53D1\u9001\u6E90\u7801\u3002": "The connection is tested before saving. Each test calls the model and may incur charges. Automatic review sends experiment summaries and candidate details to DeepSeek. In SSH mode, the key is never sent to the GPU server. Local Linux autonomous development may also send source code.",
  "\u79FB\u9664\u5BC6\u94A5": "Remove key",
  "\u4EC5\u6240\u6709\u8005\u53EF\u7528": "Owner only",
  "AGH \u6A21\u578B\u5DF2\u4FDD\u5B58 \xB7 {0} / {1}": "AGH model saved \xB7 {0} / {1}",
  "\u68C0\u6D4B\u5230\u5916\u90E8 OpenCode": "External OpenCode detected",
  "\u6258\u7BA1 OpenCode \u72B6\u6001\u672A\u77E5": "Managed OpenCode status unknown",
  "\u6258\u7BA1 OpenCode {0} \u5DF2\u5B89\u88C5": "Managed OpenCode {0} installed",
  "\u6258\u7BA1 OpenCode {0} \u5F85\u5B89\u88C5": "Managed OpenCode {0} not installed",
  "DeepSeek \u5BC6\u94A5\u5DF2\u4FDD\u5B58": "DeepSeek key saved",
  "DeepSeek \u5BC6\u94A5\u672A\u4FDD\u5B58": "DeepSeek key not saved",
  "\u6240\u9009\u6A21\u578B\u5DF2\u4E0D\u5728 AGH \u5217\u8868\u4E2D\u3002\u8BF7\u6062\u590D\u539F\u914D\u7F6E\u5E76\u5237\u65B0\uFF0C\u6216\u9009\u62E9\u5176\u4ED6\u6A21\u578B\u540E\u6D4B\u8BD5\u5E76\u4FDD\u5B58\u3002": "The selected model is no longer listed in AGH. Restore the original settings and refresh, or select another model, then test and save it.",
  "AGH \u4E2D\u6CA1\u6709\u6A21\u578B\u3002\u8BF7\u5148\u5728 AGH \u4E2D\u914D\u7F6E\u6A21\u578B\u8D26\u6237\uFF0C\u518D\u5237\u65B0\u5217\u8868\u3002": "No models in AGH. Set up a model account in AGH, then refresh the list.",
  "AGH \u672A\u6307\u5B9A\u9ED8\u8BA4\u6A21\u578B\uFF0C\u8BF7\u9009\u62E9\u8981\u4F7F\u7528\u7684\u7EBF\u8DEF\u548C\u6A21\u578B\u3002": "AGH has no default model. Select a route and model.",
  "\u7EBF\u8DEF {0} \u7684\u6A21\u578B {1} \u4E0D\u53EF\u7528\u3002\u8BF7\u5728 AGH \u4E2D\u8865\u5145\u51ED\u636E\u540E\u5237\u65B0\uFF0C\u6216\u9009\u62E9\u5176\u4ED6\u6A21\u578B\u3002": "Model {1} on route {0} is unavailable. Add credentials in AGH and refresh, or select another model.",
  "\u7EBF\u8DEF {0} \xB7 \u6A21\u578B {1}": "Route: {0} \xB7 Model: {1}",
  "\u4E0A\u4E0B\u6587 {0} tokens": "Context: {0} tokens",
  "\u6700\u5927\u8F93\u51FA {0} tokens": "Max output: {0} tokens",
  "\u6B63\u5728\u8BFB\u53D6 AGH \u6A21\u578B\u2026": "Loading AGH models\u2026",
  "\u9ED8\u8BA4 \xB7 {0} / {1} \xB7 \u4E0D\u53EF\u7528\uFF08\u7F3A\u5C11\u51ED\u636E\uFF09": "Default \xB7 {0} / {1} \xB7 Unavailable (missing credentials)",
  "\u9ED8\u8BA4 \xB7 {0} / {1}": "Default \xB7 {0} / {1}",
  "{0} / {1} \xB7 \u4E0D\u53EF\u7528\uFF08\u7F3A\u5C11\u51ED\u636E\uFF09": "{0} / {1} \xB7 Unavailable (missing credentials)",
  "\u5DF2\u79FB\u9664 \xB7 {0} / {1}": "Removed \xB7 {0} / {1}",
  "\u8BF7\u9009\u62E9 AGH \u6A21\u578B": "Select an AGH model",
  "\u65E0\u6CD5\u8BFB\u53D6\u6A21\u578B\u5217\u8868": "Cannot load model list",
  "{0} \u8BF7\u786E\u8BA4 AGH \u652F\u6301\u540E\u53F0\u6A21\u578B\u8C03\u7528\u4E14\u5DF2\u4FE1\u4EFB\u6B64\u63D2\u4EF6\uFF0C\u518D\u5237\u65B0\u5217\u8868\u3002": "{t0} Make sure AGH supports background model calls and trusts this plugin, then refresh the list.",
  "\u7559\u7A7A\u6D4B\u8BD5\u5DF2\u4FDD\u5B58\u7684\u5BC6\u94A5\uFF0C\u8F93\u5165\u65B0\u5BC6\u94A5\u53EF\u66FF\u6362": "Leave blank to test saved key, or enter a new key",
  "\u8F93\u5165 DeepSeek API Key": "Enter a DeepSeek API key",
  "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u5E76\u6D4B\u8BD5 {0} / {1}\u2026": "Waiting for approval and testing {0} / {1}\u2026",
  "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u5207\u6362\u5230 OpenCode\u2026": "Waiting for approval to switch to OpenCode\u2026",
  "\u672A\u6536\u5230\u6A21\u578B\u6D4B\u8BD5\u7ED3\u679C\uFF0C\u8BF7\u91CD\u8BD5\u3002": "No model test result received. Try again.",
  "\u914D\u7F6E\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u52A0\u8F7D\u540E\u518D\u6D4B\u8BD5\u3002": "Settings changed. Reload before testing again.",
  "\u6A21\u578B\u8C03\u7528\u6D4B\u8BD5\u901A\u8FC7\u3002\u672C\u6B21\u6D4B\u8BD5\u672A\u4FDD\u5B58\u914D\u7F6E\u3002": "Model test passed. No settings were saved.",
  "\u672A\u786E\u8BA4\u52A9\u624B\u914D\u7F6E\u5DF2\u751F\u6548\uFF0C\u8BF7\u91CD\u65B0\u52A0\u8F7D\u914D\u7F6E\u3002": "Could not confirm that assistant settings took effect. Reload settings.",
  "\u6A21\u578B\u8C03\u7528\u6D4B\u8BD5\u901A\u8FC7\uFF0C\u5DF2\u4FDD\u5B58 AGH \u7EBF\u8DEF\u548C\u6A21\u578B\u3002": "Model test passed. AGH route and model saved.",
  "\u5DF2\u5207\u6362\u5230 OpenCode \u517C\u5BB9\u6A21\u5F0F\u3002": "Switched to OpenCode compatibility mode.",
  "\u5DF2\u79BB\u5F00\u670D\u52A1\u5668\u73AF\u5883\u3002": "You left Server setup.",
  "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u6216\u79FB\u9664\u5BC6\u94A5\u2026": "Waiting for approval or removing the key\u2026",
  "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u3001\u51C6\u5907 OpenCode \u5E76\u6D4B\u8BD5 DeepSeek \u8FDE\u63A5\u2026": "Waiting for approval, preparing OpenCode and testing the DeepSeek connection\u2026",
  "\u5DF2\u79FB\u9664 DeepSeek \u5BC6\u94A5\uFF0C\u4FDD\u7559\u5DF2\u5B89\u88C5\u7684 OpenCode\u3002": "DeepSeek key removed. OpenCode remains installed.",
  "\u672A\u6536\u5230\u8FDE\u63A5\u6D4B\u8BD5\u7ED3\u679C\uFF0C\u8BF7\u91CD\u65B0\u6D4B\u8BD5\u3002": "No connection test result received. Test again.",
  "\u8FDE\u63A5\u6D4B\u8BD5\u901A\u8FC7\uFF0CDeepSeek \u5BC6\u94A5\u5DF2\u4FDD\u5B58\u3002": "Connection test passed. DeepSeek key saved.",
  "\u8FDE\u63A5\u6D4B\u8BD5\u901A\u8FC7\u3002\u672C\u6B21\u6D4B\u8BD5\u672A\u4FDD\u5B58\u5BC6\u94A5\u3002": "Connection test passed. The key was not saved.",
  "\u5DF2\u4FDD\u5B58\u7684\u5BC6\u94A5\u8FDE\u63A5\u6D4B\u8BD5\u901A\u8FC7\u3002": "Connection test passed with the saved key.",
  "\u64CD\u4F5C\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u5BC6\u94A5\u6216\u7A0D\u540E\u91CD\u8BD5\u3002": "Action failed. Check the key or try again later."
};

// src/locales/data.js
var data_default = {
  // Evaluation data
  "\u672C\u5730\u6570\u636E\u96C6": "Local datasets",
  "\u5237\u65B0\u90E8\u7F72\u72B6\u6001": "Refresh deployment status",
  "\u90E8\u7F72\u7ECF AGH \u5BA1\u6279\u540E\uFF0C\u4EC5\u901A\u8FC7 SSH \u540C\u6B65\u5230\u6307\u5B9A\u5DE5\u4F5C\u533A\u3002\u5185\u5BB9\u76F8\u540C\u7684\u526F\u672C\u6821\u9A8C\u540E\u590D\u7528\uFF0C\u4E0D\u8986\u76D6\u5176\u4ED6\u7248\u672C\u3002": "After approval in AGH, datasets sync over SSH to the specified workspace only. Identical copies are verified and reused. Other versions are never overwritten.",
  "\u79FB\u9664\u4EC5\u5220\u9664\u5F53\u524D AGH \u914D\u7F6E\u4E2D\u7684\u4E0A\u4F20\u6570\u636E\uFF0C\u670D\u52A1\u5668\u526F\u672C\u548C\u5DF2\u6709\u4EFB\u52A1\u5747\u4FDD\u7559\u3002": "Removal only deletes the upload from this AGH profile. Server copies and existing tasks are kept.",
  "\u4E0A\u4F20\u4E1A\u52A1\u8BF7\u6C42": "Upload production requests",
  "\u4E1A\u52A1\u8BF7\u6C42\u4EC5\u7528\u4E8E L1 / L2 \u541E\u5410\u6D4B\u91CF\uFF0C\u4E0D\u8BC4\u4F30\u7B54\u6848\u8D28\u91CF\u3002L3 \u4ECD\u4F7F\u7528\u6807\u51C6 GSM8K\u3002": "Production requests measure throughput in L1 and L2 only, not answer quality. L3 still uses standard GSM8K.",
  "\u9009\u62E9 JSON \u6216 JSONL \u6587\u4EF6": "Choose a JSON or JSONL file",
  "UTF-8 \u7F16\u7801\uFF0C\u539F\u6587\u4EF6\u4E0D\u8D85\u8FC7 4 MiB\u3001\u6700\u591A 10,000 \u6761\u3002gzip \u538B\u7F29\u540E\u4E0A\u9650\u4E3A 512 KiB\uFF0C\u8D85\u8FC7 40 KiB \u9700\u9010\u7247\u6388\u6743\u3002": "Use UTF-8, up to 4 MiB and 10,000 requests. The gzip limit is 512 KiB. Above 40 KiB, approve each part separately.",
  "\u8BF7\u4EC5\u4E0A\u4F20\u5DF2\u8131\u654F\u7684\u6570\u636E\u3002": "Only upload de-identified data. ",
  "\u5BA1\u6279\u540E\u4FDD\u5B58\u5230\u5F53\u524D AGH \u914D\u7F6E\uFF0C\u4E0D\u4F1A\u81EA\u52A8\u53D1\u9001\u5230\u670D\u52A1\u5668\u3002": "After approval, AGH saves it to this profile without automatically sending it to the server.",
  "\u4E0A\u4F20\u5230 AGH": "Upload to AGH",
  "\u6587\u4EF6\u683C\u5F0F\u4E0E\u793A\u4F8B": "File formats and examples",
  "\u6BCF\u6761\u8BF7\u6C42\u53EA\u9009 prompt\u3001question \u6216 messages \u4E2D\u7684\u4E00\u79CD\u3002\u53EF\u9644\u5E26 answer\uFF0C\u4F46\u8C03\u4F18\u4F1A\u5FFD\u7565\u5B83\u3002messages \u4E2D\u7684\u89D2\u8272\u9650 system\u3001user\u3001assistant\uFF0C\u6700\u540E\u4E00\u6761\u5FC5\u987B\u662F user\u3002": "Use exactly one of prompt, question or messages per request. Tuning ignores the optional answer field. Allowed roles in messages are system, user and assistant. The last message must be from user.",
  "JSON \xB7 \u4E00\u4E2A\u6570\u7EC4": "JSON \xB7 One array",
  '[ {"prompt":"\u7528\u4E00\u53E5\u8BDD\u4ECB\u7ECD\u676D\u5DDE\u3002"}, {"question":"\u5982\u4F55\u7533\u8BF7\u9000\u8D27\uFF1F","answer":"\u5728\u8BA2\u5355\u9875\u63D0\u4EA4\u7533\u8BF7\u3002"} ]': '[\n  {"prompt":"Describe Hangzhou in one sentence."},\n  {"question":"How do I request a return?","answer":"Submit a request on the order page."}\n]',
  "JSONL \xB7 \u6BCF\u884C\u4E00\u4E2A\u5BF9\u8C61": "JSONL \xB7 One object per line",
  '{"prompt":"\u628A\u8FD9\u53E5\u8BDD\u8BD1\u6210\u82F1\u6587\uFF1A\u660E\u5929\u89C1\u3002"} {"messages":[{"role":"system","content":"\u4F60\u662F\u5BA2\u670D\u3002"},{"role":"user","content":"\u8BA2\u5355\u53D1\u8D27\u4E86\u5417\uFF1F"}]}': '{"prompt":"Translate into French: See you tomorrow."}\n{"messages":[{"role":"system","content":"You are a support agent."},{"role":"user","content":"Has my order shipped?"}]}',
  "\u79FB\u9664\u672C\u5730\u6570\u636E": "Remove local copy",
  "\u4E00\u952E\u90E8\u7F72": "Deploy",
  "SSH \u5DF2\u65AD\u5F00\u3002\u53EF\u79BB\u7EBF\u7BA1\u7406\u6570\u636E\uFF0C\u91CD\u65B0\u8FDE\u63A5\u540E\u518D\u90E8\u7F72\u5230\u5DE5\u4F5C\u533A\u3002": "SSH disconnected. You can manage datasets offline. Reconnect to deploy to the workspace.",
  "\u53EF\u79BB\u7EBF\u7BA1\u7406\u6570\u636E\u3002\u90E8\u7F72\u524D\uFF0C\u8BF7\u5728\u670D\u52A1\u5668\u73AF\u5883\u4E2D\u521D\u59CB\u5316 SSH \u5DE5\u4F5C\u533A\u3002": "You can manage datasets offline. Before deploying, initialize the SSH workspace in Server setup.",
  "\u524D\u5F80\u670D\u52A1\u5668\u73AF\u5883": "Go to server setup",
  "\u914D\u7F6E\u670D\u52A1\u5668\u73AF\u5883": "Set up server",
  "\u5237\u65B0\u6570\u636E\u96C6": "Refresh datasets",
  "\u91CD\u65B0\u9009\u62E9": "Choose another file",
  "\u672A\u8FDE\u63A5\u5DE5\u4F5C\u533A": "Workspace disconnected",
  "\u5DF2\u90E8\u7F72 \xB7 \u5DF2\u6821\u9A8C": "Deployed \xB7 Verified",
  "\u6821\u9A8C\u4E2D": "Verifying",
  "\u672A\u90E8\u7F72": "Not deployed",
  "\u72B6\u6001\u672A\u77E5": "Unknown status",
  "\u5185\u7F6E \xB7 OpenAI GSM8K \xB7 MIT \u8BB8\u53EF \xB7 \u79BB\u7EBF\u53EF\u7528 \xB7 L1 / L2 / L3": "Built in \xB7 OpenAI GSM8K \xB7 MIT license \xB7 Available offline \xB7 L1 / L2 / L3",
  "\u7528\u6237\u4E0A\u4F20 \xB7 \u4EC5 L1 / L2": "Uploaded \xB7 L1 / L2 only",
  "\u6B63\u5728\u8BFB\u53D6\u672C\u5730\u6570\u636E\u96C6\u2026": "Loading local datasets\u2026",
  "\u65E0\u6CD5\u6821\u9A8C\u90E8\u7F72\u72B6\u6001": "Could not verify deployment status",
  "\u65E0\u6CD5\u8BFB\u53D6\u6570\u636E\u96C6": "Could not load datasets",
  "\u6B63\u5728\u51C6\u5907\u4E0A\u4F20\u2026": "Preparing upload\u2026",
  "\u6B63\u5728\u7B49\u5F85 AGH \u5BA1\u6279\u2026": "Waiting for approval in AGH\u2026",
  "\u5DF2\u79BB\u5F00\u8BC4\u6D4B\u6570\u636E\u9875": "Evaluation data page closed",
  "\u4E0A\u4F20\u7B2C {0} / {1} \u7247 \xB7 \u8BF7\u5728 AGH \u4E2D\u9010\u6B21\u6388\u6743\u3002": "Uploading part {0} of {1} \xB7 Approve each part in AGH.",
  "\u5185\u5BB9\u76F8\u540C\uFF0C\u5DF2\u590D\u7528\u672C\u5730\u6570\u636E\u3002": "Identical content found. Reused the local copy.",
  "\u5DF2\u4FDD\u5B58\u5230\u5F53\u524D AGH \u914D\u7F6E\u3002": "Saved to this AGH profile.",
  "\u5DF2\u6821\u9A8C\u5E76\u590D\u7528\u670D\u52A1\u5668\u526F\u672C\u3002": "Verified and reused the server copy.",
  "\u5DF2\u90E8\u7F72\u5230\u5F53\u524D\u5DE5\u4F5C\u533A\u3002": "Deployed to this workspace.",
  "\u5DF2\u4ECE\u672C\u5730\u79FB\u9664\u3002\u670D\u52A1\u5668\u526F\u672C\u548C\u5DF2\u6709\u4EFB\u52A1\u5747\u4FDD\u7559\u3002": "Local copy removed. Server copies and existing tasks were kept.",
  // Upload, validation and deployment errors
  "\u6700\u591A\u652F\u6301 10000 \u6761\u8BF7\u6C42\u3002": "The limit is 10,000 requests.",
  "JSONL \u7B2C {0} \u884C\u683C\u5F0F\u9519\u8BEF\u3002": "Invalid JSONL on line {0}.",
  "JSON \u683C\u5F0F\u9519\u8BEF\uFF0C\u8BF7\u63D0\u4F9B\u8BF7\u6C42\u6570\u7EC4\u3002": "Invalid JSON. Provide an array of requests.",
  "\u8BF7\u9009\u62E9\u6587\u4EF6\u540D\u4E0D\u8D85\u8FC7 180 \u5B57\u7B26\u7684 .json \u6216 .jsonl \u6587\u4EF6\u3002": "Choose a .json or .jsonl file with a name of 180 characters or fewer.",
  "\u6587\u4EF6\u4E0D\u80FD\u4E3A\u7A7A\u6216\u8D85\u8FC7 4 MiB\u3002": "The file must not be empty or exceed 4 MiB.",
  "\u8BF7\u4F7F\u7528\u652F\u6301\u5B89\u5168\u4E0A\u4F20\u7684\u65B0\u7248\u6D4F\u89C8\u5668\uFF0C\u901A\u8FC7 localhost \u6216 HTTPS \u8BBF\u95EE AGH\u3002": "For secure uploads, use a current browser and open AGH via localhost or HTTPS.",
  "\u65E0\u6CD5\u8BFB\u53D6\u6587\u4EF6\uFF0C\u8BF7\u4F7F\u7528 UTF-8 \u7F16\u7801\u3002": "Could not read the file. Use UTF-8 encoding.",
  "\u89C4\u8303\u5316\u540E\u7684\u8BF7\u6C42\u8D85\u8FC7 8 MiB\uFF0C\u8BF7\u62C6\u5206\u540E\u518D\u4E0A\u4F20\u3002": "Normalized requests exceed 8 MiB. Split the file before uploading.",
  "\u538B\u7F29\u540E\u8D85\u8FC7 512 KiB\uFF0C\u8BF7\u62C6\u5206\u540E\u518D\u4E0A\u4F20\u3002": "Compressed data exceeds 512 KiB. Split the file before uploading.",
  "\u5206\u7247\u56DE\u6267\u4E0D\u5339\u914D\uFF0C\u672A\u5B8C\u6210\u5BFC\u5165\u3002\u8BF7\u91CD\u65B0\u4E0A\u4F20\u3002": "Part confirmation mismatch. The import did not finish. Upload the file again.",
  "\u670D\u52A1\u5668\u5C1A\u672A\u540C\u6B65\u6B64\u6570\u636E\u96C6\uFF0C\u8BF7\u5148\u540C\u6B65\u5230\u5F53\u524D\u5DE5\u4F5C\u533A\u3002": "This dataset is not on the server yet. Sync it to this workspace first.",
  "\u670D\u52A1\u5668\u6570\u636E\u96C6\u7684\u5185\u5BB9\u3001\u6587\u4EF6\u6216\u6743\u9650\u5DF2\u53D8\u5316\uFF0C\u8BF7\u68C0\u67E5\u5DE5\u4F5C\u533A\uFF1B\u4E0D\u4F1A\u8986\u76D6\u5DF2\u6709\u526F\u672C\u3002": "Dataset contents, files or permissions changed on the server. Check the workspace. Existing copies will not be overwritten.",
  "\u6570\u636E\u96C6\u7F16\u53F7\u65E0\u6548\u3002": "Invalid dataset ID.",
  "\u6570\u636E\u96C6\u6216\u8BC4\u6D4B\u534F\u8BAE\u6458\u8981\u4E0D\u7B26\u3002": "Dataset or evaluation protocol digest mismatch.",
  "\u5185\u7F6E GSM8K-1319 \u9898\u5E93\u6216\u63D0\u793A\u8BCD\u534F\u8BAE\u65E0\u6548\u3002": "Invalid built-in GSM8K-1319 questions or prompt protocol.",
  "\u4E1A\u52A1\u6570\u636E\u96C6\u9700\u8981 1 \u81F3 10000 \u6761\u6837\u672C\u3002": "A production dataset needs 1 to 10,000 samples.",
  "\u7B2C {0} \u6761\u6837\u672C\u9700\u8981\u975E\u7A7A prompt \u6216\u4EE5 user \u7ED3\u5C3E\u7684\u6709\u6548 messages\u3002": "Sample {0} needs a nonempty prompt or valid messages ending with a user message.",
  "\u4E1A\u52A1\u6570\u636E\u96C6\u4E0D\u662F\u89C4\u8303\u7684 UTF-8 JSON\u3002": "The production dataset is not canonical UTF-8 JSON.",
  "\u6570\u636E\u96C6 JSON \u7F16\u7801\u6216\u683C\u5F0F\u65E0\u6548\u3002": "Invalid dataset JSON encoding or format.",
  "\u6570\u636E\u96C6\u7F16\u7801\u65E0\u6548\u6216\u8D85\u51FA\u5927\u5C0F\u9650\u5236\u3002": "Invalid dataset encoding or dataset too large.",
  "\u6570\u636E\u96C6\u7F16\u7801\u65E0\u6548\u3002": "Invalid dataset encoding.",
  "\u6570\u636E\u96C6\u4E3A\u7A7A\u6216\u8D85\u51FA\u5927\u5C0F\u9650\u5236\u3002": "Dataset is empty or too large.",
  "\u6837\u672C\u6570\u5FC5\u987B\u662F 1 \u81F3 10000 \u7684\u6574\u6570\u3002": "Sample count must be an integer from 1 to 10,000.",
  "\u6837\u672C\u6570\u8D85\u8FC7\u6570\u636E\u96C6\u6761\u6570\u3002": "Sample count exceeds the dataset size.",
  "\u8BF7\u6307\u5B9A\u5F85\u68C0\u67E5\u7684\u6570\u636E\u96C6\u7F16\u53F7\u5217\u8868\u3002": "Specify the dataset IDs to check.",
  "\u4E0D\u652F\u6301\u7684\u6570\u636E\u96C6\u64CD\u4F5C\u3002": "Unsupported dataset operation.",
  "\u4E1A\u52A1\u6570\u636E\u96C6\u4E0D\u80FD\u6307\u5B9A\u8BC4\u6D4B\u534F\u8BAE\u3002": "Production datasets cannot specify an evaluation protocol.",
  "\u65E0\u6CD5\u8BFB\u53D6\u6216\u540C\u6B65\u670D\u52A1\u5668\u6570\u636E\u96C6\uFF0C\u8BF7\u68C0\u67E5\u5DE5\u4F5C\u533A\u6743\u9650\u3001\u5DF2\u6709\u526F\u672C\u548C\u53EF\u7528\u7A7A\u95F4\u3002": "Could not read or sync the dataset on the server. Check workspace permissions, existing copies and available space.",
  // Public knowledge
  "L3 \u6DF1\u5EA6\u5B9E\u9A8C\u4F1A\u79BB\u7EBF\u68C0\u7D22\u968F\u63D2\u4EF6\u63D0\u4F9B\u7684\u7ECF\u9A8C\uFF0C\u751F\u6210\u5019\u9009\u65B9\u6848\u3002\u8FD9\u91CC\u4EC5\u5C55\u793A\u6458\u8981\u3002": "L3 experiments search the bundled knowledge offline to generate candidates. Only summaries are shown here.",
  "\u524D\u5F80\u73AF\u5883\u521D\u59CB\u5316": "Go to environment setup",
  "\u91CD\u65B0\u8BFB\u53D6": "Reload",
  "\u6765\u6E90\uFF1AInference Techniques (lxe) \xB7": "Source: Inference Techniques (lxe) \xB7",
  "\u7ECF\u9A8C\u5206\u7C7B": "Knowledge category",
  "\u6BCF\u4E2A\u5149\u70B9\u4EE3\u8868\u4E00\u6761\u7ECF\u9A8C\uFF0C\u9009\u62E9\u661F\u7FA4\u7B5B\u9009\u5206\u7C7B\u3002": "Each dot is one entry. Select a cluster to filter by category.",
  "\u6682\u505C\u52A8\u6548": "Pause motion",
  "\u7EE7\u7EED\u52A8\u6548": "Resume motion",
  "\u5339\u914D\u7ECF\u9A8C": "Matches",
  "\u6E05\u9664\u7B5B\u9009": "Clear filters",
  "\u7ECF\u9A8C\u6458\u8981": "Knowledge summary",
  "\u641C\u7D22\u516C\u5F00\u7ECF\u9A8C": "Search public knowledge",
  "\u641C\u7D22\u6807\u9898\u3001\u6458\u8981\u6216 ID": "Title, summary or ID",
  "\u4E0A\u4E00\u9875": "Previous",
  "\u4E0B\u4E00\u9875": "Next",
  "\u516C\u5F00\u7ECF\u9A8C\u6761\u76EE": "Public knowledge entries",
  "\u6CA1\u6709\u5339\u914D\u7684\u7ECF\u9A8C\uFF0C\u8BF7\u66F4\u6362\u5206\u7C7B\u6216\u641C\u7D22\u8BCD\u3002": "No matching entries. Try a different category or search term.",
  "\u7B2C {0}\u2013{1} \u6761\uFF0C\u5171 {2} \u6761": "{0}\u2013{1} of {2}",
  "\u5171 0 \u6761": "0 entries",
  "\u6B63\u5728\u8BFB\u53D6\u516C\u5F00\u7ECF\u9A8C\u2026": "Loading public knowledge\u2026",
  "\u5168\u90E8\u5206\u7C7B ({0})": "All categories ({0})",
  "1 \u6761\u7ECF\u9A8C \xB7 1 \u4E2A\u5206\u7C7B": "1 entry \xB7 1 category",
  "{0} \u6761\u7ECF\u9A8C \xB7 1 \u4E2A\u5206\u7C7B": "{0} entries \xB7 1 category",
  "{0} \u6761\u7ECF\u9A8C \xB7 {1} \u4E2A\u5206\u7C7B": "{0} entries \xB7 {1} categories",
  "\u65E0\u6CD5\u8BFB\u53D6\u516C\u5F00\u7ECF\u9A8C\u3002": "Could not load public knowledge.",
  // API tasks
  "\u7B80\u5316\u4EFB\u52A1\u6309\u65F6\u95F4\u9884\u7B97\u63A8\u8FDB\uFF0C\u9047\u5230\u590D\u6838\u6B65\u9AA4\u65F6\u7B49\u5F85\u5BA1\u6279\u3002AGH \u81EA\u4E3B\u5F00\u53D1\u3001\u8865\u4E01\u5BA1\u6279\u4E0E\u4E0B\u8F7D\u8BF7\u4F7F\u7528\u300C\u6DF1\u5EA6\u4F18\u5316\uFF08L3\uFF09\u300D\u3002": "Simple tasks run within a time budget and pause for approval at review steps. Use Deep optimization (L3) for autonomous development with AGH, patch approvals and downloads.",
  "\u65B0\u5EFA\u4EFB\u52A1": "New task",
  "\u4EFB\u52A1\u6240\u5C5E\u5DE5\u4F5C\u533A": "Task workspace",
  "\u53EF\u67E5\u770B\u5DF2\u6709\u4EFB\u52A1\u3002\u65B0\u5EFA\u4EFB\u52A1\u524D\uFF0C\u8BF7\u5148\u914D\u7F6E GPU \u670D\u52A1\u5668\u548C\u5B9E\u9A8C\u76EE\u5F55\u3002": "You can view existing tasks. To create a task, configure a GPU server and an experiment directory first.",
  "\u65B0\u5EFA\u7B80\u5316\u4EFB\u52A1": "New simple task",
  "\u6536\u8D77": "Collapse",
  "\u4EE5": "Use",
  "\u4E3A\u57FA\u7EBF\uFF0C\u964D\u4F4E\u6BCF\u4E2A\u8F93\u51FA\u8BCD\u5143\u7684\u8017\u65F6\uFF08TPOT\uFF09\u3002\u9884\u7B97\u4E3A 10 \u81F3 4320 \u5206\u949F\uFF0C\u4ECE\u542F\u52A8\u65F6\u7B97\u8D77\uFF0C\u5305\u542B\u7B49\u5F85\u5BA1\u6279\u7684\u65F6\u95F4\u3002": " as the baseline to reduce time per output token (TPOT). The budget is 10 to 4,320 minutes from launch, including time spent waiting for approval.",
  "\u672C\u5165\u53E3\u4EC5\u540C\u673A Linux \u4E0A\u7684 OpenCode \u53EF\u6839\u636E\u5B9E\u6D4B\u70ED\u70B9\u548C\u516C\u5F00\u8D44\u6599\u5F00\u53D1\u65B0\u8865\u4E01\uFF0C\u5F00\u53D1\u65F6\u53EF\u80FD\u5411\u6A21\u578B\u670D\u52A1\u53D1\u9001\u6846\u67B6\u6E90\u7801\u3002\u672A\u542F\u7528\u65F6\uFF0C\u4EFB\u52A1\u53EF\u80FD\u5728 S3 \u6682\u505C\u3002SSH \u81EA\u4E3B\u5F00\u53D1\u8BF7\u4F7F\u7528\u300C\u6DF1\u5EA6\u4F18\u5316\uFF08L3\uFF09\u300D\u7684 AGH \u6A21\u578B\u3002": "Here, only OpenCode on the same Linux host can develop new patches from measured hotspots and public sources. It may send framework source code to the model service. Without OpenCode, tasks may pause at S3. For autonomous development over SSH, use an AGH model in Deep optimization (L3).",
  "\u91CD\u65B0\u9884\u68C0": "Recheck",
  "\u6700\u8FD1\u4EFB\u52A1\u5217\u8868": "Recent task list",
  "\u4EFB\u52A1\u8FDB\u5EA6": "Task progress",
  "\u67E5\u770B\u5173\u8054\u5B9E\u9A8C": "View linked experiment",
  "\u4EBA\u5DE5\u5BA1\u6279": "Manual approval",
  "\u672C\u6B21\u51B3\u5B9A": "Decision",
  "\u5BA1\u6279\u5907\u6CE8\uFF08\u9009\u586B\uFF09": "Review note (optional)",
  "\u586B\u5199\u590D\u6838\u4F9D\u636E\u6216\u505C\u6B62\u539F\u56E0\uFF0C\u8BF7\u52FF\u5305\u542B\u5BC6\u94A5\u7B49\u654F\u611F\u4FE1\u606F": "Explain your decision or why you stopped the task. Omit keys and other sensitive information.",
  "\u9A73\u56DE\u6216\u505C\u6B62\u5C06\u7ED3\u675F\u672C\u4EFB\u52A1\u3002": "Rejecting or stopping ends this task.",
  "\u4EFB\u52A1\u62A5\u544A": "Task report",
  "\u4F18\u5316\u6210\u529F": "Optimization succeeded",
  "\u5B8C\u6210 \xB7 \u672A\u83B7\u6536\u76CA": "Completed \xB7 No gain",
  "\u672A\u83B7\u6536\u76CA": "No gain",
  "\u7B49\u5F85\u542F\u52A8": "Waiting to start",
  "\u51C6\u5907\u4E0E\u57FA\u7EBF": "Setup and baseline",
  "\u5F00\u53D1\u4E0E\u9A8C\u8BC1": "Development and validation",
  "\u6027\u80FD\u4E0E\u8D28\u91CF\u9A8C\u6536": "Performance and quality checks",
  "\u751F\u6210\u62A5\u544A": "Generating report",
  "\u5DF2\u7ED3\u675F": "Finished",
  "\u6279\u51C6": "Approve",
  "\u63A5\u53D7\u57FA\u7EBF\u5E76\u7EE7\u7EED": "Accept baseline and resume",
  "\u786E\u8BA4\u5E76\u7EE7\u7EED": "Confirm and resume",
  "\u9A73\u56DE\u5E76\u7ED3\u675F": "Reject and end task",
  "\u505C\u6B62\u4EFB\u52A1": "Stop task",
  "\u4E3B\u76EE\u6807": "Primary objective",
  "\u975E\u52A3\u6307\u6807": "Non-inferiority metrics",
  "\u53D8\u5316": "Change",
  "\u5224\u5B9A": "Verdict",
  "\u566A\u58F0\u5BB9\u9650\uFF1A": "Noise tolerance: ",
  "\u5019\u9009\u53D8\u66F4": "Candidate changes",
  "\u7ED3\u679C": "Result",
  "\u955C\u50CF\uFF1A": "Image: ",
  "\u6682\u65E0\u6307\u6807\u6216\u5019\u9009\u53D8\u66F4\u3002": "No metrics or candidate changes yet.",
  "GPU \u5F20\u6570\u987B\u4E3A\u6B63\u6574\u6570\u3002": "GPU count must be a positive integer.",
  "\u6B63\u5728\u68C0\u67E5\u6743\u91CD\u548C\u53EF\u7528 GPU\u2026": "Checking weights and available GPUs\u2026",
  "\u9884\u68C0\u901A\u8FC7 \xB7 1 \u5F20 GPU\u3002": "Preflight passed \xB7 1 GPU.",
  "\u9884\u68C0\u901A\u8FC7 \xB7 1 \u5F20 GPU\u3002{0}": "Preflight passed \xB7 1 GPU. {t0}",
  "\u9884\u68C0\u901A\u8FC7 \xB7 {0} \u5F20 GPU\u3002": "Preflight passed \xB7 {0} GPUs.",
  "\u9884\u68C0\u901A\u8FC7 \xB7 {0} \u5F20 GPU\u3002{1}": "Preflight passed \xB7 {0} GPUs. {t1}",
  "\u6B63\u5728\u83B7\u53D6\u670D\u52A1\u5668\u6A21\u578B\u2026": "Loading server models\u2026",
  "\u518D\u6B21\u63D0\u4EA4\u524D\uFF0C\u8BF7\u5148\u6838\u5BF9\u6700\u8FD1\u4EFB\u52A1\u5E76\u91CD\u65B0\u9884\u68C0\u3002": "Check recent tasks and rerun preflight before submitting again.",
  "\u4EFB\u52A1\u5217\u8868\u683C\u5F0F\u65E0\u6548\u3002": "Invalid task list format.",
  "\u5386\u53F2\u7248\u672C\u53EA\u8BFB\uFF0C\u65E0\u6CD5\u65B0\u5EFA\u3001\u5BA1\u6279\u6216\u53D6\u6D88\u4EFB\u52A1\u3002": "Version history is read-only. You cannot create, approve or cancel tasks.",
  "\u5386\u53F2\u7248\u672C\u53EA\u8BFB\uFF0C\u65E0\u6CD5\u65B0\u5EFA\u3001\u5BA1\u6279\u6216\u53D6\u6D88\u4EFB\u52A1\u3002{0}": "Version history is read-only. You cannot create, approve or cancel tasks. {t0}",
  "\u5F53\u524D\u5DE5\u4F5C\u533A\u4ECD\u4F7F\u7528\u65E7\u7248\u8FD0\u884C\u5668\uFF0C\u4EFB\u52A1\u53EA\u8BFB\u3002\u8BF7\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883\u300D\u5347\u7EA7\u5DE5\u4F5C\u533A\u540E\u518D\u64CD\u4F5C\u3002": "This workspace uses an older runner. Tasks are read-only until you upgrade the workspace in Server setup.",
  "\u5386\u53F2\u7248\u672C\u5217\u8868\u683C\u5F0F\u65E0\u6548\u3002": "Invalid version history format.",
  "\u5386\u53F2\u7248\u672C \xB7 {0}\uFF08\u53EA\u8BFB\uFF09": "Version \xB7 {0} (read-only)",
  "\u5DF2\u4E0D\u53EF\u7528 \xB7 {0}": "Unavailable \xB7 {0}",
  "\u5171 1 \u4E2A\u5386\u53F2\u7248\u672C": "1 previous version",
  "\u5171 {0} \u4E2A\u5386\u53F2\u7248\u672C": "{0} previous versions",
  "\u6682\u65E0\u5386\u53F2\u7248\u672C\u3002": "No previous versions.",
  "\u65E0\u6CD5\u8BFB\u53D6\u5386\u53F2\u7248\u672C\uFF1A{0}": "Could not load version history: {t0}",
  "\u5DF2\u52A0\u8F7D {0} \u6761": "{0} loaded",
  "\u8BF7\u9009\u62E9\u51B3\u5B9A": "Choose a decision",
  "\u5DF2\u7528\u65F6\u95F4": "Elapsed time",
  "{0} \u65F6 {1} \u5206 {2} \u79D2": "{0}h {1}m {2}s",
  "\u5F53\u524D\u7B97\u5B50": "Current operator",
  "\u6B63\u5728\u8BFB\u53D6\u4EFB\u52A1\u8BE6\u60C5\u2026": "Loading task details\u2026",
  "\u6B64\u5386\u53F2\u7248\u672C\u6CA1\u6709 API \u4EFB\u52A1\u3002": "This version has no API tasks.",
  "\u6682\u65E0\u7B80\u5316\u4EFB\u52A1\u3002\u5B9E\u9A8C\u9875\u521B\u5EFA\u7684\u5B9E\u9A8C\u4E0D\u4F1A\u5217\u5728\u8FD9\u91CC\u3002": "No simple tasks yet. Experiments created on the Experiments page are not listed here.",
  "\u4EFB\u52A1\u8BE6\u60C5\u4E0E\u9009\u62E9\u4E0D\u7B26\uFF0C\u8BF7\u5237\u65B0\u3002": "Task details do not match the selected task. Refresh the list.",
  "\u4EFB\u52A1\u62A5\u544A\u4E0E\u9009\u62E9\u4E0D\u7B26\uFF0C\u8BF7\u5237\u65B0\u3002": "The report does not match the selected task. Refresh the list.",
  "\u672A\u80FD\u8BFB\u53D6\u4EFB\u52A1\uFF0C\u8BF7\u5237\u65B0\u91CD\u8BD5\u3002": "Could not load tasks. Refresh and try again.",
  "\u6B63\u5728\u7B49\u5F85\u64CD\u4F5C\u56DE\u6267\u2026": "Waiting for confirmation\u2026",
  "\u56DE\u6267\u4E2D\u7684\u4EFB\u52A1\u7F16\u53F7\u65E0\u6548\uFF0C\u8BF7\u6838\u5BF9\u6700\u8FD1\u4EFB\u52A1\u3002": "The confirmation contains an invalid task ID. Check recent tasks.",
  "\u4EFB\u52A1 {0} \u5DF2\u63D0\u4EA4\u3002": "Task {0} submitted.",
  "\u5DF2\u53D6\u6D88\u4EFB\u52A1\uFF0C\u505C\u6B62\u540E\u7EED\u63A8\u8FDB\u3002": "Task canceled. No further steps will run.",
  "\u5BA1\u6279\u51B3\u5B9A\u5DF2\u63D0\u4EA4\u3002": "Review decision submitted.",
  "\u5BA1\u6279\u5907\u6CE8\u7F16\u7801\u540E\u8D85\u51FA\u8BF7\u6C42\u957F\u5EA6\uFF0C\u8BF7\u7F29\u77ED\u5907\u6CE8\u3002": "The encoded review note exceeds the request length limit. Shorten the note.",
  "SSH \u670D\u52A1\u5668\u5DF2\u914D\u7F6E\u3002\u53EF\u67E5\u770B\u5DF2\u6709\u4EFB\u52A1\uFF0C\u542F\u7528 L3 \u540E\u624D\u80FD\u65B0\u5EFA\u4EFB\u52A1\u3002": "SSH server configured. You can view existing tasks. Enable L3 to create new ones.",
  "\u67E5\u770B\u6DF1\u5EA6\u4F18\u5316\u72B6\u6001": "View deep optimization status",
  // GPUs, models and preflight
  "\u8BF7\u586B\u5199\u4EE5 / \u5F00\u5934\u7684\u670D\u52A1\u5668\u6A21\u578B\u76EE\u5F55\uFF0C\u4E0D\u5141\u8BB8 . \u6216 .. \u8DEF\u5F84\u6BB5\u3002": "Enter a server model directory starting with /. Do not use . or .. path segments.",
  "\u6B63\u5728\u8BFB\u53D6\u6A21\u578B\u2026": "Loading models\u2026",
  "\u624B\u52A8\u586B\u5199\u670D\u52A1\u5668\u6A21\u578B\u76EE\u5F55": "Enter a server model directory",
  "\u9884\u7F6E\u5217\u8868\u4E0D\u53EF\u7528\uFF0C\u624B\u52A8\u586B\u5199\u670D\u52A1\u5668\u6A21\u578B\u76EE\u5F55": "Presets unavailable. Enter a server model directory.",
  "\u6A21\u578B\u76EE\u5F55\u5DF2\u53D8\u5316\uFF0C\u624B\u52A8\u586B\u5199\u670D\u52A1\u5668\u6A21\u578B\u76EE\u5F55": "Model directory changed. Enter the server path.",
  "\u76EE\u5F55\u68C0\u67E5\u901A\u8FC7\uFF0C\u6A21\u578B\u7CBE\u5EA6 {0}\uFF0C\u5171 {1} \u4E2A\u6743\u91CD\u6587\u4EF6\u3002": "Directory verified. Precision: {0}. Weight files: {1}.",
  "\u53EF\u5206\u914D": "Available",
  "\u4E0D\u53EF\u5206\u914D": "Unavailable",
  "\u4FDD\u7559\u5361": "Reserved",
  "\u9009\u62E9\u677F\u5361\u67E5\u770B\u6700\u8FD1\u4E00\u6B21\u8BFB\u53D6\u7684\u5229\u7528\u7387\u548C\u663E\u5B58\u3002": "Select a GPU to inspect its last reported utilization and memory.",
  "\u9A71\u52A8\u4E0E\u73AF\u5883": "Drivers and environment",
  "\u6A21\u578B\u8BE6\u60C5": "Model details",
  "\u5173\u95ED\u8BE6\u60C5": "Close details",
  "GPU \u5229\u7528\u7387": "GPU utilization",
  "\u5DF2\u7528 / \u603B\u663E\u5B58": "GPU memory used / total",
  "\u672A\u77E5 MiB": "Unknown MiB",
  "\u67B6\u6784": "Architecture",
  "\u8BA1\u7B97\u80FD\u529B": "Compute capability",
  "\u8BA1\u7B97\u8FDB\u7A0B": "Compute processes",
  "\u5269\u4F59\u663E\u5B58": "Free memory",
  "GPU \u6216\u7AEF\u53E3\u5DF2\u9501\u5B9A": "GPU or port locked",
  "\u4EFB\u52A1\u542F\u52A8\u9884\u7559": "Reserved for task startup",
  "\u670D\u52A1\u5668\u4FDD\u7559\u5361": "Reserved by server",
  "\u65E0\u6CD5\u8BC6\u522B GPU \u67B6\u6784": "Unrecognized GPU architecture",
  "\u663E\u5B58\u4FE1\u606F\u7F3A\u5931\u6216\u5F02\u5E38": "GPU memory data missing or invalid",
  "\u670D\u52A1\u5668\u672A\u8FD4\u56DE GPU \u6E05\u5355\u3002": "The server did not return a GPU inventory.",
  "\u53EF\u89C1 GPU": "Visible GPUs",
  "\u5F53\u524D\u73AF\u5883\u53EF\u89C1\u7684\u6574\u5361": "Full GPUs visible in this environment",
  "\u7A7A\u95F2 GPU": "Idle GPUs",
  "\u65E0\u8BA1\u7B97\u8FDB\u7A0B\u3001\u4EFB\u52A1\u9501\u6216\u542F\u52A8\u9884\u7559": "No compute processes, task locks or startup reservations",
  "\u53EF\u5206\u914D GPU": "Available GPUs",
  "\u7A7A\u95F2\u4E14\u672A\u4FDD\u7559\uFF0C\u67B6\u6784\u4E0E\u663E\u5B58\u4FE1\u606F\u6709\u6548": "Idle and unreserved, with valid architecture and memory data",
  "NVIDIA \u9A71\u52A8": "NVIDIA driver",
  "\u9A71\u52A8\u6700\u9AD8\u652F\u6301 CUDA": "Max CUDA version",
  "PyTorch \u7F16\u8BD1\u7528 CUDA": "PyTorch build CUDA",
  "\u672A\u53D1\u73B0\u53EF\u89C1 GPU\uFF0C\u8BF7\u68C0\u67E5\u5B9E\u9A8C\u670D\u52A1\u5668\u7684\u8BBE\u5907\u5206\u914D\u548C CUDA \u53EF\u89C1\u8303\u56F4\u3002": "No GPUs are visible. Check device allocation and CUDA visibility on the experiment server.",
  "\u591A\u5361\u4EFB\u52A1\u9700\u4F7F\u7528\u76F8\u540C\u578B\u53F7\u3001\u67B6\u6784\u548C\u663E\u5B58\u5BB9\u91CF\u7684 GPU\uFF0C\u5B9E\u9645\u5F20\u6570\u4EE5\u6A21\u578B\u9884\u68C0\u4E3A\u51C6\u3002": "Multi-GPU tasks require matching GPU models, architectures and memory sizes. Model preflight determines the actual count.",
  "\u670D\u52A1\u5668\u672A\u8FD4\u56DE\u6A21\u578B\u76EE\u5F55\u3002": "The server did not return a model catalog.",
  "\u672A\u627E\u5230\u9884\u7F6E\u6A21\u578B\uFF0C\u53EF\u5728\u65B0\u5EFA\u4EFB\u52A1\u65F6\u624B\u52A8\u586B\u5199\u670D\u52A1\u5668\u6A21\u578B\u76EE\u5F55\u3002": "No preset models found. Enter a model directory on the server when creating a task.",
  "\u7CBE\u5EA6 / \u91CF\u5316": "Precision / quantization",
  "\u53C2\u6570\u91CF": "Parameters",
  "\u9884\u8BA1 GPU": "Est. GPUs",
  "\u5F85\u9884\u68C0": "Not checked",
  "{0} \u5F20": "{0}",
  "\u4EC5\u5C55\u793A": "View only",
  "\u4E0D\u7B26\u5408\u5B9E\u9A8C\u8981\u6C42\uFF1A{0}": "Does not meet experiment requirements: {t0}",
  "\u5171 {0} \u4E2A\u6A21\u578B\u3002\u6253\u5F00\u8BE6\u60C5\u540E\u53EF\u53D1\u8D77\u9884\u68C0\uFF0C\u4E0D\u4F1A\u81EA\u52A8\u63D0\u4EA4\u3002\u4EC5\u5C55\u793A\u7684\u6A21\u578B\u53EF\u5728\u65B0\u5EFA\u4EFB\u52A1\u65F6\u624B\u52A8\u586B\u5199\u76EE\u5F55\u5E76\u9884\u68C0\u3002": "Models: {0}. Open details to run preflight without submitting a task. For view-only models, enter the directory when creating a task to run preflight.",
  "\u670D\u52A1\u5668\u8BBE\u7F6E": "Server settings",
  "SSH \u670D\u52A1\u5668\u5DF2\u914D\u7F6E\u3002\u542F\u7528 L3 \u540E\u53EF\u5728\u8FD9\u91CC\u9009\u62E9\u6DF1\u5EA6\u4F18\u5316\u7684 GPU \u548C\u6A21\u578B\u3002": "SSH server configured. Enable L3 to select GPUs and models for deep optimization here.",
  "\u8BF7\u5148\u5728\u670D\u52A1\u5668\u8BBE\u7F6E\u4E2D\u914D\u7F6E\u5B9E\u9A8C\u73AF\u5883\uFF0C\u518D\u67E5\u770B GPU \u548C\u6A21\u578B\u76EE\u5F55\u3002": "Configure the experiment environment in Server settings to view GPUs and models.",
  "GPU \u6E05\u5355": "GPU inventory",
  "\u6A21\u578B\u76EE\u5F55": "Model catalog",
  "\u5237\u65B0GPU \u6E05\u5355": "Refresh GPUs",
  "\u5237\u65B0\u6A21\u578B\u76EE\u5F55": "Refresh models",
  "\u6B63\u5728\u8BFB\u53D6\u2026": "Loading\u2026",
  "\u66F4\u65B0\u4E8E {0}": "Updated at {t0}"
};

// src/locales/tune.js
var tune_default = {
  "\u5173\u95ED\u9762\u677F": "Close panel",
  "\u62D6\u52A8\u753B\u5E03 \xB7 \u6EDA\u8F6E\u7F29\u653E": "Drag to pan \xB7 Scroll to zoom",
  "\u62D6\u52A8\u5E73\u79FB \xB7 Esc \u8FD4\u56DE\u9009\u62E9": "Drag to pan \xB7 Esc to select",
  "\u753B\u5E03\u5DE5\u5177": "Canvas tools",
  "\u9009\u62E9": "Select",
  "\u5E73\u79FB": "Pan",
  "\u7F29\u5C0F": "Zoom out",
  "\u6062\u590D\u539F\u59CB\u5927\u5C0F": "Reset zoom",
  "\u653E\u5927": "Zoom in",
  "\u9002\u5E94\u753B\u5E03": "Zoom to fit",
  "\u753B\u5E03\u7F29\u7565\u56FE \xB7 \u70B9\u51FB\u5B9A\u4F4D": "Minimap \xB7 Click to navigate",
  "\u6392\u961F\u4E2D": "Queued",
  "\u6267\u884C\u4E2D": "Running",
  "\u5931\u8D25": "Failed",
  "\u5DF2\u53D6\u6D88": "Canceled",
  "\u68C0\u6D4B\u4E2D\u2026": "Checking\u2026",
  "\u68C0\u6D4B\u4E2D": "Checking",
  "\u68C0\u6D4B\u5931\u8D25": "Check failed",
  "\u5F85\u68C0\u67E5": "Check required",
  "\u5F85\u8C03\u4F18": "Ready to tune",
  "\u67E5\u770B\u670D\u52A1\u5668\u73AF\u5883": "View server setup",
  "\u5237\u65B0\u8D44\u6E90\u4E0E\u4EFB\u52A1": "Refresh resources & tasks",
  "\u6700\u8FD1\u4EFB\u52A1": "Recent tasks",
  "\u68C0\u67E5\u670D\u52A1\u5668\u73AF\u5883": "Check server setup",
  "\u7F16\u8F91\u4E0B\u6B21\u914D\u7F6E": "Edit next run",
  "\u5F00\u59CB\u79BB\u7EBF\u8C03\u4F18": "Start offline tuning",
  "\u5F53\u524D\u4EFB\u52A1 {0} \xB7 {1} \xB7 {2} \xB7 \u524D {3} \u6761 \xB7 \u5355\u5361\u541E\u5410\u91CF\u5BF9\u6BD4": "Task {0} \xB7 {1} \xB7 {2} \xB7 First {3} samples \xB7 Single-GPU throughput comparison",
  "\u5F53\u524D\u4EFB\u52A1 {0} \xB7 {1} \xB7 {2} \xB7 \u524D 1 \u6761 \xB7 \u5355\u5361\u541E\u5410\u91CF\u5BF9\u6BD4": "Task {0} \xB7 {1} \xB7 {2} \xB7 First sample \xB7 Single-GPU throughput comparison",
  "\u5F53\u524D\u4EFB\u52A1 {0} \xB7 {1} \xB7 \u6A21\u62DF\u8BF7\u6C42 \xB7 \u5355\u5361\u541E\u5410\u91CF\u5BF9\u6BD4": "Task {0} \xB7 {1} \xB7 Synthetic requests \xB7 Single-GPU throughput comparison",
  "\u4E0B\u6B21\u914D\u7F6E\u9884\u89C8": "Next run preview",
  "\u5C1A\u672A\u6D4B\u91CF": "Not measured yet",
  "\u4EFB\u52A1\u914D\u7F6E": "Task setup",
  "\u4E0B\u6B21\u914D\u7F6E": "Next run",
  "\u672C\u5730\u6A21\u578B": "Local model",
  "\u8FD0\u884C\u73AF\u5883": "Runtime",
  "\u4EFB\u52A1\u663E\u5361": "Task GPU",
  "\u8C03\u4F18\u7B56\u7565": "Tuning strategy",
  "\u6682\u65E0\u6A21\u578B": "No models",
  "\u65E0\u7A7A\u95F2\u663E\u5361": "No idle GPUs",
  "\u6A21\u62DF\u8BF7\u6C42 \xB7 256 \u2192 64": "Test \xB7 256 \u2192 64",
  "\u6838\u5BF9\u6837\u672C\u6570": "Check sample count",
  "\u524D 1 \u6761": "First sample",
  "\u524D {0} \u6761": "First {0} samples",
  "L1 \xB7 \u663E\u5B58\u4E0E\u5E76\u53D1": "L1 \xB7 VRAM & concurrency",
  "L2 \xB7 \u56FE\u4E0E\u6CE8\u610F\u529B": "L2 \xB7 Graphs & attn.",
  "\u5355\u5361\u541E\u5410\u91CF\u5BF9\u6BD4": "Single-GPU throughput comparison",
  "\u67E5\u770B\u8C03\u4F18\u4EFB\u52A1": "View tuning task",
  "\u914D\u7F6E\u4E0B\u6B21\u8C03\u4F18": "Set up the next tuning run",
  "\u57FA\u51C6": "Baseline",
  "\u5019\u9009 0{0} \xB7 \u4E0E\u672C\u6B21\u9ED8\u8BA4\u57FA\u51C6\u5BF9\u7167": "Candidate 0{0} \xB7 Compared with the baseline for this run",
  "\u5019\u9009 0{0}": "Candidate 0{0}",
  "\u9ED8\u8BA4\u57FA\u51C6": "Default baseline",
  "SGLang \u9ED8\u8BA4\u53C2\u6570": "SGLang defaults",
  "\u9759\u6001\u663E\u5B58 75%": "75% static VRAM",
  "\u9759\u6001\u663E\u5B58 85%": "85% static VRAM",
  "\u9650\u5236\u5E76\u53D1 8": "Max concurrency: 8",
  "\u5173\u95ED CUDA Graph": "CUDA Graph off",
  "Triton \u6CE8\u610F\u529B": "Triton attention",
  "FlashInfer \u6CE8\u610F\u529B": "FlashInfer attention",
  "\u63A8\u8350": "Recommended",
  "\u4FDD\u7559\u9ED8\u8BA4": "Keep defaults",
  "\u6D4B\u91CF\u4E2D": "Measuring",
  "\u5F85\u6D4B": "Pending",
  "\u672A\u6D4B": "Not tested",
  "\u5DF2\u6D4B\u7EC4\u6570": "Configurations tested",
  "{0} \xB7 \u5DF2\u6D4B {1} / 4 \u7EC4": "{t0} \xB7 {1} of 4 tested",
  "\u4F9D\u6B21\u6D4B\u91CF\u9ED8\u8BA4\u57FA\u51C6\u548C\u4E09\u7EC4\u5019\u9009\uFF0C\u4EC5\u6BD4\u8F83\u541E\u5410\u91CF\u3002": "Tests the baseline and three alternatives in order, comparing throughput only.",
  "\u63A8\u8350\u53C2\u6570": "Recommended flags",
  "\u5EFA\u8BAE\u4FDD\u7559\u9ED8\u8BA4\u53C2\u6570": "Keep the default settings",
  "\u53D6\u6D88\u8C03\u4F18": "Cancel tuning",
  "\u4EFB\u52A1\u8BE6\u60C5": "Task details",
  "\u8FD4\u56DE\u4EFB\u52A1": "Back to task",
  "\u8BF7\u5728\u670D\u52A1\u5668\u73AF\u5883\u4E2D\u68C0\u6D4B\u5E76\u521D\u59CB\u5316 SGLang \u8FD0\u884C\u5668\u3002": "Go to Server setup to check and initialize the SGLang runner.",
  "\u5F53\u524D\u5DE5\u4F5C\u533A\u4ECD\u4F7F\u7528\u65E7\u7248\u8FD0\u884C\u5668\uFF0C\u8C03\u4F18\u4EFB\u52A1\u53EA\u8BFB\u3002\u8BF7\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883\u300D\u5347\u7EA7\u5DE5\u4F5C\u533A\u540E\u518D\u64CD\u4F5C\u3002": "Tuning tasks are read-only because this workspace uses an older runner. Upgrade the workspace in Server setup to continue.",
  "\u4EFB\u52A1\u8FD0\u884C\u4E2D\uFF0C\u8BF7\u6682\u7F13\u5347\u7EA7\u63D2\u4EF6\u3002\u5F53\u524D\u5DE5\u4F5C\u533A\u4ECD\u4F7F\u7528\u65E7\u7248\u8FD0\u884C\u5668\uFF0C\u8C03\u4F18\u4EFB\u52A1\u53EA\u8BFB\u3002\u8BF7\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883\u300D\u5347\u7EA7\u5DE5\u4F5C\u533A\u540E\u518D\u64CD\u4F5C\u3002": "Wait until the task finishes before upgrading the plugin. Tuning tasks are read-only because this workspace uses an older runner. Upgrade the workspace in Server setup to continue.",
  "\u65E7\u7248\u5DE5\u4F5C\u533A\u53EA\u8BFB": "Legacy workspace \xB7 Read-only",
  "\u5237\u65B0\u8D44\u6E90": "Refresh resources",
  "\u6B63\u5728\u6838\u5BF9\u8FD0\u884C\u5668\u3001\u6A21\u578B\u4E0E\u663E\u5361\u5360\u7528\u2026": "Checking the runner, models and GPU usage\u2026",
  "\u73AF\u5883\u5C31\u7EEA": "Environment ready",
  "SGLang \u672A\u8BC6\u522B\u7248\u672C": "SGLang version unknown",
  "\u6CA1\u6709\u53EF\u7528\u6A21\u578B\u6216\u7A7A\u95F2\u663E\u5361\u3002": "No available model or idle GPU.",
  "{0} \u8BF7\u5728\u670D\u52A1\u5668\u73AF\u5883\u4E2D\u91CD\u65B0\u68C0\u6D4B\u3002": "{t0} Run the check again in Server setup.",
  "SGLang \u6E90\u7801": "SGLang source",
  "SGLang \u6E90\u7801\uFF1A": "SGLang source: ",
  "Git\uFF1A": "Git: ",
  "\u63D0\u4EA4\u672A\u77E5": "Unknown commit",
  "\u4FEE\u6539\u72B6\u6001\u672A\u77E5": "Change status unknown",
  "\u6E90\u7801\u5305\u6709\u4FEE\u6539": "Source modified",
  "\u6E90\u7801\u5305\u65E0\u4FEE\u6539": "Source unchanged",
  "\u57FA\u51C6\u6A21\u5757\uFF1A": "Benchmark module: ",
  "\u672A\u68C0\u6D4B\u5230": "Not detected",
  "\u5DF2\u6388\u6743\u4ED3\u5E93\u5916\u8DEF\u5F84\uFF1A": "Approved paths outside the repository: ",
  "\u7A7A\u95F2\u663E\u5361": "Idle GPU",
  "\u7BA1\u7406\u8BC4\u6D4B\u6570\u636E": "Manage evaluation data",
  "\u6A21\u62DF\u8BF7\u6C42\uFF08\u9ED8\u8BA4\uFF09": "Synthetic requests (default)",
  "\u5185\u7F6E \xB7 {0} \xB7 {1} \u6761 \xB7 {2}": "Built-in \xB7 {0} \xB7 {1} samples \xB7 {2}",
  "\u4E0A\u4F20 \xB7 {0} \xB7 {1} \u6761 \xB7 {2}": "Uploaded \xB7 {0} \xB7 {1} samples \xB7 {2}",
  "\u539F\u6570\u636E\u96C6\u5DF2\u4E0D\u53EF\u7528\uFF0C\u5DF2\u5207\u6362\u4E3A\u6A21\u62DF\u8BF7\u6C42\u3002\u8BF7\u91CD\u65B0\u6838\u5BF9\u8D1F\u8F7D\u3002": "The selected dataset is no longer available. Switched to synthetic requests. Review the workload before starting.",
  "\u4F7F\u7528\u524D\u51E0\u6761": "Use the first N samples",
  "\u8BF7\u8F93\u5165 1 \u81F3 {0} \u4E4B\u95F4\u7684\u6574\u6570\u3002": "Enter a whole number from 1 to {0}.",
  "\u5185\u7F6E \xB7 {0} \xB7 1 \u6761 \xB7 {1}": "Built-in \xB7 {0} \xB7 1 sample \xB7 {1}",
  "\u4E0A\u4F20 \xB7 {0} \xB7 1 \u6761 \xB7 {1}": "Uploaded \xB7 {0} \xB7 1 sample \xB7 {1}",
  "\u7B56\u7565": "Strategy",
  "L1 \xB7 \u663E\u5B58\u4E0E\u5E76\u53D1\u53C2\u6570": "L1 \xB7 GPU memory and concurrency",
  "L2 \xB7 CUDA Graph \u4E0E\u6CE8\u610F\u529B\u540E\u7AEF": "L2 \xB7 CUDA Graph and attention backend",
  "\u9ED8\u8BA4\u57FA\u51C6\u4E0E 3 \u7EC4\u5019\u9009\u53C2\u6570": "Baseline and 3 candidate configurations",
  "\u6D4B\u91CF\u65B9\u6848": "Benchmark plan",
  "\u6BCF\u6279\u8BF7\u6C42": "Batch size",
  "\u6700\u591A 4 \u6761": "Up to 4",
  "\u9884\u70ED\u540E\u6D4B\u91CF": "After warmup",
  "3 \u6B21": "3 runs",
  "\u5355\u7EC4\u65F6\u9650": "Time limit per test",
  "15 \u5206\u949F": "15 minutes",
  "\u6309\u987A\u5E8F\u5904\u7406\u524D 1 \u81F3 {0} \u6761\uFF0C\u6BCF\u6279\u6700\u591A 4 \u6761\uFF0C\u6BCF\u6761\u8F93\u51FA 64 tokens\u3002\u5BA1\u6279\u540E\u4F1A\u540C\u6B65\u5B8C\u6574\u6570\u636E\u96C6\u5230 SSH \u5DE5\u4F5C\u533A\uFF0C\u6216\u590D\u7528\u5DF2\u6821\u9A8C\u7684\u526F\u672C\u3002\u53D6\u603B\u541E\u5410\u91CF\u7684\u4E2D\u4F4D\u6570\u3002": "Processes the first 1 to {0} samples in order, in batches of up to 4, with 64 output tokens per sample. After approval, the full dataset is synced to the SSH workspace or a verified copy is reused. Reports median total throughput.",
  "\u6BCF\u6761\u6A21\u62DF\u8BF7\u6C42\u8F93\u5165 256\u3001\u8F93\u51FA 64 tokens\u3002\u53D6\u603B\u541E\u5410\u91CF\u7684\u4E2D\u4F4D\u6570\u3002": "Each synthetic request uses 256 input tokens and 64 output tokens. Reports median total throughput.",
  "\u53EA\u52A0\u8F7D\u672C\u5730 safetensors\uFF0C\u4E0D\u6267\u884C\u6A21\u578B\u81EA\u5B9A\u4E49\u4EE3\u7801\uFF0C\u4E0D\u66F4\u6539\u5728\u7EBF\u670D\u52A1\u3002\u4EC5\u6BD4\u8F83\u541E\u5410\u91CF\uFF0C\u4E0A\u7EBF\u524D\u8BF7\u53E6\u884C\u9A8C\u8BC1\u8F93\u51FA\u8D28\u91CF\u3002": "Only local safetensors are loaded. Custom model code is not run, and live services stay unchanged. This compares throughput only. Verify output quality separately before deployment.",
  "\u8C03\u4F18\u8BE6\u60C5": "Tuning details",
  "\u6700\u8FD1\u8C03\u4F18\u4EFB\u52A1": "Recent tuning tasks",
  "\u5355\u5361\u79BB\u7EBF\u57FA\u51C6": "Single-GPU offline benchmark",
  "\u4EC5\u6D4B\u541E\u5410": "Throughput only",
  "\u6BCF\u6B21\u52A0\u8F7D 20 \u6761": "20 tasks at a time",
  "\u6BCF 5 \u79D2\u5237\u65B0": "Refreshes every 5 seconds",
  "\u541E\u5410\u91CF\u5BF9\u6BD4": "Throughput comparison",
  "\u52A0\u8F7D\u66F4\u591A\u4EFB\u52A1": "Load more tasks",
  "\u5F53\u524D\u5DE5\u4F5C\u533A\u6682\u65E0\u8C03\u4F18\u4EFB\u52A1\u3002\u5B8C\u6210\u8C03\u4F18\u540E\uFF0C\u53EF\u5728\u8FD9\u91CC\u5BF9\u6BD4\u5404\u7EC4\u53C2\u6570\u4E0E\u9ED8\u8BA4\u57FA\u51C6\u7684\u541E\u5410\u91CF\u3002": "No tuning tasks in this workspace yet. Once a run finishes, compare each configuration\u2019s throughput with the default baseline here.",
  "\u8BE5\u4EFB\u52A1\u5DF2\u4E0D\u5728\u6700\u8FD1\u4EFB\u52A1\u4E2D\u3002": "This task is no longer in the recent tasks list.",
  "\u65E0\u6CD5\u5237\u65B0\u8C03\u4F18\u4EFB\u52A1\uFF1A{0}": "Could not refresh tuning tasks: {t0}",
  "\u6B63\u5728\u63D0\u4EA4\u8C03\u4F18\u4EFB\u52A1\u2026": "Submitting tuning task\u2026",
  "\u6B63\u5728\u53D6\u6D88\u8C03\u4F18\u4EFB\u52A1\u2026": "Canceling tuning task\u2026",
  "\u4EFB\u52A1 {0} \xB7 {1}": "Task {0} \xB7 {t1}",
  "\u67E5\u770B\u5BF9\u6BD4": "Compare",
  "\u6A21\u62DF\u8BF7\u6C42 \xB7 \u8F93\u5165 256\u3001\u8F93\u51FA 64 tokens": "Synthetic requests \xB7 256 input and 64 output tokens",
  "\u8F83\u9ED8\u8BA4\u57FA\u51C6": "vs. baseline",
  "\u672A\u8D85\u8FC7\u9ED8\u8BA4\u57FA\u51C6\uFF0C\u4FDD\u7559\u9ED8\u8BA4\u53C2\u6570": "No improvement over the baseline. Keep the defaults.",
  "{0}\u541E\u5410\u91CF": "{t0} throughput",
  "\u65E0\u7ED3\u679C": "No result",
  "\u76F8\u5BF9\u9ED8\u8BA4\u57FA\u51C6 {0}\uFF1A{1}": "{1} vs. the baseline of {0}",
  "\u8BE5\u7EC4\u541E\u5410\u91CF\u6700\u9AD8\uFF0C\u5EFA\u8BAE\u4F7F\u7528\u4EE5\u4E0A\u542F\u52A8\u53C2\u6570\u3002": "This configuration had the highest throughput. Use the launch flags above.",
  "\u5019\u9009\u6CA1\u6709\u8D85\u8FC7\u9ED8\u8BA4\u57FA\u51C6\uFF0C\u5EFA\u8BAE\u4FDD\u7559\u9ED8\u8BA4\u53C2\u6570\u3002": "No candidate beat the baseline. Keep the default settings.",
  "\u6B63\u5728\u6D4B\u91CF\u672C\u7EC4\u541E\u5410\u91CF\u3002": "Measuring throughput for this configuration.",
  "\u672C\u7EC4\u6CA1\u6709\u6D4B\u91CF\u7ED3\u679C\u3002": "No results for this configuration.",
  "\u5C1A\u672A\u6D4B\u91CF\u3002": "Not measured yet.",
  "\u53EA\u6BD4\u8F83\u541E\u5410\u91CF\uFF0C\u4E0D\u66F4\u6539\u5728\u7EBF\u670D\u52A1\u3002\u4E0A\u7EBF\u524D\u8BF7\u53E6\u884C\u9A8C\u8BC1\u8D28\u91CF\u3002": "This compares throughput only and leaves live services unchanged. Verify quality separately before deployment."
};

// src/locales/experiment.js
var experiment_default = {
  "{0} / \u5DF2\u63D0\u4EA4\u68C0\u67E5 {1} \u6B21": "{t0} / Submissions: {1}",
  "\u5DF2\u63D0\u4EA4\u68C0\u67E5 {0} \u6B21 \xB7 {1}": "Submissions: {0} \xB7 {t1}",
  "\u4EFB\u52A1": "Runs",
  "\u9636\u6BB5": "Stages",
  "\u5B9E\u9A8C\u8FDB\u5EA6": "Experiment progress",
  "\u5F00\u53D1": "Dev",
  "\u5F00\u53D1\u4E0E\u590D\u6838": "Development & review",
  "\u57FA\u7EBF": "Baseline",
  "\u57FA\u7EBF\u4E0E\u9A8C\u6536": "Baseline & validation",
  "\u5B9E\u6D4B": "Results",
  "\u6D4B\u91CF\u8BC1\u636E\u4E0E\u4EA4\u4ED8": "Measurements & delivery",
  "\u5B9E\u9A8C\u8BE6\u60C5": "Experiment details",
  "\u5237\u65B0\u4EFB\u52A1": "Refresh runs",
  "\u67E5\u770B\u9A8C\u6536\u62A5\u544A": "Validation report",
  "\u5B9E\u9A8C\u8FDB\u7A0B": "Experiment stages",
  "\u5B8C\u6210": "Complete",
  "\u67E5\u770B\u9636\u6BB5\u8BE6\u60C5": "View stage details",
  "S0 {0}\uFF0C{1}": "S0 {t0}, {t1}",
  "S1 {0}\uFF0C{1}": "S1 {t0}, {t1}",
  "S2 {0}\uFF0C{1}": "S2 {t0}, {t1}",
  "S3 {0}\uFF0C{1}": "S3 {t0}, {t1}",
  "S4 {0}\uFF0C{1}": "S4 {t0}, {t1}",
  "S5 {0}\uFF0C{1}": "S5 {t0}, {t1}",
  "S6 {0}\uFF0C{1}": "S6 {t0}, {t1}",
  "S7 {0}\uFF0C{1}": "S7 {t0}, {t1}",
  "S{0} {1} \xB7 {2} \xB7 \u67E5\u770B\u9636\u6BB5\u8BE6\u60C5": "S{0} {t1} \xB7 {t2} \xB7 View stage details",
  "\u81EA\u52A8\u5BA1\u6279": "Auto-approve",
  "\u9010\u7248\u5BA1\u6279": "Approve each version",
  "\u81EA\u52A8\u63A8\u8FDB": "Automatic progression",
  "\u9010\u9636\u6BB5\u786E\u8BA4": "Confirm each stage",
  "\u62A5\u544A\u5B8C\u6210\uFF0C\u6682\u65E0\u5339\u914D\u8865\u4E01": "Report ready, no matching patch yet",
  "\u9A8C\u6536\u672A\u901A\u8FC7\uFF0C\u672C\u8F6E\u4E0D\u4EA4\u4ED8": "Validation failed. No patch to deliver.",
  "\u7B2C {0} \u7248\u8865\u4E01\u5F85\u5BA1\u6279": "Patch v{0} needs approval",
  "\u8865\u4E01\u5F85\u5BA1\u6279": "Patch needs approval",
  "\u7B49\u5F85\u57FA\u7EBF\u9A8C\u6536": "Awaiting baseline review",
  "\u9002\u7528 SGLang \u63D0\u4EA4 {0}\u3002\u5C1A\u672A\u5B8C\u6210\u72EC\u7ACB\u6E90\u7801\u590D\u6D4B\u3002": "For SGLang commit {0}. Independent source retesting is still pending.",
  "\u9002\u7528 SGLang \u63D0\u4EA4 {0}\u3002": "For SGLang commit {0}.",
  "\u5C1A\u672A\u5B8C\u6210\u72EC\u7ACB\u6E90\u7801\u590D\u6D4B\u3002": "Independent source retesting is still pending.",
  "\u6838\u5BF9\u6027\u80FD\u6CE2\u52A8\u4E0E GSM8K \u6D4B\u91CF\u7ED3\u679C\uFF0C\u518D\u51B3\u5B9A\u662F\u5426\u63A5\u53D7\u672C\u8F6E\u57FA\u7EBF\u3002": "Review performance variability and the GSM8K results before accepting this baseline.",
  "\u8BF7\u5728\u300CAPI \u4EFB\u52A1\u300D\u4E2D\u5BA1\u6279\u6216\u53D6\u6D88\u3002": "Approve or cancel in API tasks.",
  "\u6838\u5BF9\u8865\u4E01": "Review patch",
  "\u590D\u6838\u8BB0\u5F55": "Review history",
  "\u5F00\u53D1\u65E5\u5FD7": "Development log",
  "\u67E5\u770B\u5F53\u524D\u9636\u6BB5": "View current stage",
  "\u672C\u673A\u73AF\u5883 / \u5386\u53F2\u7248\u672C {0} / {1}": "Local environment / Archived version {0} / {1}",
  "\u670D\u52A1\u5668\u73AF\u5883 / \u5386\u53F2\u7248\u672C {0} / {1}": "Server setup / Archived version {0} / {1}",
  "{0} / \u5386\u53F2\u7248\u672C {1} / {2}": "{0} / Archived version {1} / {2}",
  "\u5386\u53F2\u7248\u672C {0}": "Archived version {0}",
  "\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6\u5B9E\u9A8C\u4EFB\u52A1": "Could not load experiments",
  "\u5386\u53F2\u7248\u672C\u672A\u80FD\u8BFB\u53D6\uFF0C\u8BF7\u5237\u65B0\u4EFB\u52A1\u6216\u8FD4\u56DE\u5F53\u524D\u5DE5\u4F5C\u533A\u3002": "Could not load the archive. Refresh the runs or return to the current workspace.",
  "\u8BF7\u68C0\u67E5\u8FDE\u63A5\u5E76\u5237\u65B0\u4EFB\u52A1\u5217\u8868\uFF0C\u4EE5\u514D\u91CD\u590D\u521B\u5EFA\u5B9E\u9A8C\u3002": "Check your connection and refresh the run list to avoid creating a duplicate experiment.",
  "\u5386\u53F2\u5B9E\u9A8C": "Past experiments",
  "\u7248\u672C {0}\u3002\u8BF7\u5728\u5B9E\u9A8C\u4EFB\u52A1\u4E2D\u9009\u62E9\u7248\u672C\u548C\u8BB0\u5F55\u3002": "Version {0}. Choose a version and a run in Experiments.",
  "SSH \xB7 {0} / L3 \u5DF2\u542F\u7528": "SSH \xB7 {0} / L3 enabled",
  "SSH \xB7 {0} / \u7B49\u5F85\u914D\u7F6E": "SSH \xB7 {0} / Awaiting setup",
  "L3 \u5DF2\u542F\u7528": "L3 enabled",
  "\u7B49\u5F85\u914D\u7F6E": "Awaiting setup",
  "\u8BFB\u53D6\u5931\u8D25": "Load failed",
  "P1 \xB7 \u6BCF token \u8017\u65F6": "P1 \xB7 Time per token",
  "P2 \xB7 \u7AEF\u5230\u7AEF\u8017\u65F6": "P2 \xB7 End-to-end time",
  "GSM8K \xB7 \u6B63\u786E\u7387": "GSM8K \xB7 Accuracy",
  "\u7B49\u5F85\u9A8C\u6536": "Awaiting validation",
  "S0 \xB7 \u51BB\u7ED3\u534F\u8BAE": "S0 \xB7 Frozen protocol",
  "1 \u6761\u5192\u70DF": "1 smoke request",
  "{0} \u6761\u5192\u70DF": "{0} smoke requests",
  "GSM8K \xB7 1,319 \u9898": "GSM8K \xB7 1,319 questions",
  "S1 \xB7 \u542F\u52A8\u95F4\u6CE2\u52A8": "S1 \xB7 Run-to-run variation",
  "\u5C1A\u65E0\u6570\u636E": "No data yet",
  "GSM8K \xB7 \u6B63\u786E\u9898\u6570": "GSM8K \xB7 Correct answers",
  "\u67E5\u770B\u57FA\u7EBF": "View baseline",
  "\u5B9E\u6D4B\u8BC1\u636E": "Measurements",
  "\u672A\u5206\u7C7B": "Unclassified",
  "\u5176\u4F59": "Other",
  "\u67E5\u770B S3 \u70ED\u70B9": "View S3 hotspots",
  "S2 \u91C7\u96C6\u6027\u80FD\u6570\u636E\uFF0CS3 \u5206\u6790\u540E\u663E\u793A GPU \u65F6\u95F4\u5206\u5E03\u3002": "S2 collects performance data. The GPU time breakdown appears after S3 analysis.",
  "GPU \u65F6\u95F4\u5206\u5E03": "GPU time breakdown",
  "S3 \u70ED\u70B9\u5206\u6790": "S3 hotspot analysis",
  "1 \u4E2A\u70ED\u70B9": "1 hotspot",
  "\u67E5\u770B\u70ED\u70B9": "View hotspots",
  "\u7B49\u5F85\u5B9E\u9A8C": "Awaiting a run",
  "\u5F52\u56E0\u8986\u76D6\u7387 {0}%": "Attribution: {0}%",
  "\u9009\u62E9\u533A\u6BB5\u67E5\u770B\u5360\u6BD4": "Select a slice for its share",
  "\u5C1A\u65E0\u70ED\u70B9\u6570\u636E": "No hotspot data yet",
  "\u5F85\u914D\u7F6E": "Setup required",
  "\u5DE5\u4F5C\u533A\u5DF2\u5C31\u7EEA\uFF0C\u5C1A\u672A\u542F\u7528 L3": "Workspace ready. L3 is not enabled yet.",
  "SSH \u670D\u52A1\u5668\u5DF2\u914D\u7F6E\u3002\u8BF7\u5728\u7B2C 4 \u6B65\u9009\u62E9\u6A21\u578B\u548C GPU\uFF0C\u5B8C\u6210 S0 \u5192\u70DF\u6D4B\u8BD5\u5E76\u5C01\u5B58\u53C2\u8003\u5B9E\u9A8C\u3002": "SSH is configured. In step 4, choose a model and GPUs, run the S0 smoke test, and seal the reference run.",
  "\u521D\u59CB\u5316 L3": "Initialize L3",
  "L3 \u73AF\u5883\u521D\u59CB\u5316\u4E2D": "Setting up L3",
  "\u67E5\u770B\u6267\u884C\u8FDB\u5EA6": "View progress",
  "\u521D\u59CB\u5316\u4E2D": "Initializing",
  "S0 \u5192\u70DF\u901A\u8FC7\uFF0C\u7B49\u5F85\u786E\u8BA4\u5C01\u5B58": "S0 smoke test passed. Ready to seal.",
  "41 \u6761\u8BF7\u6C42\u5747\u65E0\u9519\u8BEF\uFF0C\u8F93\u51FA\u957F\u5EA6\u68C0\u67E5\u901A\u8FC7\u3002\u8BF7\u5728\u5411\u5BFC\u4E2D\u6838\u5BF9\u8BB0\u5F55\u5E76\u6388\u6743\u542F\u7528 L3\u3002": "All 41 requests succeeded and output lengths passed validation. Review the record in the wizard and authorize L3 activation.",
  "\u786E\u8BA4\u5C01\u5B58 S0": "Confirm and seal S0",
  "\u5F85\u5C01\u5B58": "Ready to seal",
  "\u53C2\u8003\u5B9E\u9A8C\u5DF2\u5C01\u5B58\uFF0C\u8BF7\u5728\u5411\u5BFC\u4E2D\u91CD\u65B0\u542F\u7528\uFF0C\u65E0\u9700\u91CD\u590D\u6267\u884C\u5192\u70DF\u6D4B\u8BD5\u3002": "The reference run is sealed. Retry activation in the wizard without repeating the smoke test.",
  "\u91CD\u8BD5\u542F\u7528 L3": "Retry L3 activation",
  "\u8BF7\u5728\u5411\u5BFC\u4E2D\u6838\u5BF9 S0 \u8BB0\u5F55\u548C\u670D\u52A1\u5668\u65E5\u5FD7\u3002": "Check the S0 record and server logs in the wizard.",
  "\u67E5\u770B S0 \u8BE6\u60C5": "View S0 details",
  "\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6 L3 \u72B6\u6001": "Could not load L3 status",
  "\u5237\u65B0\u72B6\u6001": "Refresh status",
  "L3 \u5DF2\u542F\u7528\uFF0C\u52A9\u624B\u5C1A\u672A\u5C31\u7EEA": "L3 is enabled, but the assistant is not ready",
  "\u8BF7\u7531 AGH \u6240\u6709\u8005\u6D4B\u8BD5\u5E76\u4FDD\u5B58\u6A21\u578B\u3002SSH \u4E0A\u7684 OpenCode \u4EC5\u652F\u6301\u590D\u6838\uFF0C\u4E0D\u80FD\u66FF\u4EE3 AGH \u81EA\u4E3B\u5F00\u53D1\u3002": "Ask the AGH owner to test and save the model. Over SSH, OpenCode can review patches but cannot replace AGH autonomous development.",
  "\u914D\u7F6E AGH \u52A9\u624B": "Set up AGH assistant",
  "L3 \u5DF2\u542F\u7528\u3002OpenCode \u5728 SSH \u4E0A\u4EC5\u652F\u6301\u590D\u6838\u3002\u65B0\u5EFA\u5B9E\u9A8C\u9700\u8981\u6258\u7BA1 SSH \u548C AGH \u52A9\u624B\u3002": "L3 is enabled. Over SSH, OpenCode supports review only. New experiments require managed SSH and the AGH assistant.",
  "L3 \u5DF2\u542F\u7528\u3002\u9009\u62E9\u6A21\u578B\u548C GPU\uFF0C\u6309\u51BB\u7ED3\u7684 GSM8K \u534F\u8BAE\u5EFA\u7ACB\u57FA\u7EBF\uFF0C\u518D\u6839\u636E\u5B9E\u6D4B\u70ED\u70B9\u548C\u516C\u5F00\u8D44\u6599\u7814\u7A76\u65B0\u8865\u4E01\u3002": "L3 is enabled. Choose a model and GPUs, establish a baseline using the frozen GSM8K protocol, then use measured hotspots and public sources to research a new patch.",
  "\u6682\u65E0\u4F18\u5316\u5B9E\u9A8C": "No optimization experiments yet",
  "\u65B0\u5EFA\u5B9E\u9A8C": "New experiment",
  "\u5F85\u521B\u5EFA": "Not created yet",
  "\u5C1A\u672A\u914D\u7F6E SSH \u670D\u52A1\u5668": "No SSH server configured",
  "\u8BF7\u5148\u914D\u7F6E GPU \u670D\u52A1\u5668\u7684 SSH \u8FDE\u63A5\uFF0C\u518D\u68C0\u6D4B\u8FD0\u884C\u73AF\u5883\u3002": "Set up SSH access to the GPU server, then check the environment.",
  "\u914D\u7F6E\u670D\u52A1\u5668": "Set up server",
  "SSH \u5DF2\u914D\u7F6E\uFF0C\u5DE5\u4F5C\u533A\u5C1A\u672A\u5C31\u7EEA": "SSH is configured, but the workspace is not ready",
  "\u8BF7\u68C0\u6D4B\u670D\u52A1\u5668\u73AF\u5883\uFF0C\u518D\u70B9\u51FB\u300C\u521D\u59CB\u5316\u5E76\u4F7F\u7528\u300D\u3002\u65E0\u9700\u91CD\u65B0\u586B\u5199 SSH \u8FDE\u63A5\u3002": "Check the server environment, then select \u201CInitialize and use\u201D. You don\u2019t need to enter the SSH details again.",
  "\u521D\u59CB\u5316\u5DE5\u4F5C\u533A": "Initialize workspace",
  "\u6B63\u5728\u8BFB\u53D6 L3 \u72B6\u6001\u2026": "Loading L3 status\u2026",
  "\u5DE5\u4F5C\u533A\u5DF2\u5C31\u7EEA\uFF0C\u6B63\u5728\u6838\u5BF9 S0 \u8BB0\u5F55\u3002": "The workspace is ready. Checking the S0 record.",
  "\u8BFB\u53D6\u4E2D": "Loading",
  "\u51C6\u5907\u4E2D": "Preparing",
  "\u5206\u6790\u6027\u80FD\u70ED\u70B9\u4E0E\u6E90\u7801": "Analyzing performance hotspots and source code",
  "\u7F16\u5199\u8865\u4E01": "Writing patch",
  "\u7B49\u5F85\u8865\u4E01\u5BA1\u6279": "Awaiting patch approval",
  "\u5B9E\u6D4B\u8865\u4E01\u6548\u679C": "Benchmarking patch",
  "\u4FEE\u590D\u8865\u4E01": "Repairing patch",
  "\u590D\u6838\u5019\u9009": "Reviewing candidate",
  "\u6B63\u5F0F\u9A8C\u8BC1\u4E2D": "Running formal validation",
  "\u8FDE\u7EED 10 \u5206\u949F\u65E0\u8FDB\u5C55\uFF0C\u5F00\u53D1\u5DF2\u505C\u6B62": "Development stopped after 10 minutes without progress",
  "GPU \u5B9E\u6D4B\u8D85\u65F6\uFF0C\u5DF2\u786E\u8BA4\u505C\u6B62": "GPU benchmark timed out and has stopped",
  "\u5DF2\u53D1\u5E03\u5019\u9009": "Candidate published",
  "\u5DF2\u62D2\u7EDD\u8865\u4E01": "Patch rejected",
  "\u5DF2\u8FBE\u65F6\u95F4\u4E0A\u9650": "Time limit reached",
  "\u81EA\u52A8\u63A8\u8FDB\u7ED3\u675F": "Automatic progression ended",
  "\u9759\u6001\u6821\u9A8C\u4E2D": "Running static checks",
  "\u9759\u6001\u6821\u9A8C\u672A\u901A\u8FC7": "Static checks failed",
  "\u7B49\u5F85\u5BA1\u6279": "Awaiting approval",
  "\u5DF2\u62D2\u7EDD": "Rejected",
  "\u5B9E\u6D4B\u4E2D": "Benchmarking",
  "\u5B9E\u6D4B\u5931\u8D25": "Benchmark failed",
  "\u5B9E\u6D4B\u901A\u8FC7": "Benchmark passed",
  "\u6267\u884C\u72B6\u6001\u672A\u77E5": "Execution status unknown",
  "\u8865\u91C7\u7ED3\u679C\u672A\u77E5\uFF0C\u4E0D\u80FD\u7EED\u8DD1": "Cannot resume: capture result unknown",
  "GPU \u5B9E\u6D4B\u7ED3\u679C\u672A\u77E5\uFF0C\u4E0D\u80FD\u91CD\u8BD5": "Cannot retry: GPU benchmark result unknown",
  "\u72B6\u6001\u5F85\u6838\u5BF9": "Status needs review",
  "\u5DF2\u63D0\u4EA4\u68C0\u67E5 {0} \u6B21": "Submissions: {0}",
  "\u8865\u4E01\u63D0\u4EA4\u5E76\u8FDB\u5165\u68C0\u67E5\u624D\u8BA1\u6B21\uFF0C\u8865\u91C7\u548C\u672A\u5B8C\u6210\u7684\u8349\u7A3F\u4E0D\u8BA1\u6B21\u3002\u7F16\u5199\u65F6\u8FDE\u7EED 10 \u5206\u949F\u65E0\u8FDB\u5C55\u5C31\u505C\u6B62\u3002\u91CD\u590D\u8BFB\u53D6\u548C\u65E5\u5FD7\u8F93\u51FA\u4E0D\u7B97\u8FDB\u5C55\u3002\u6BCF\u6B21 GPU \u5F00\u53D1\u5B9E\u6D4B\u6700\u591A 30 \u5206\u949F\u3002": "Only patches submitted for checking count toward the limit. Extra captures and unfinished drafts do not. Coding stops after 10 minutes without progress. Repeated reads and log output do not count as progress. Each development benchmark on the GPU is limited to 30 minutes.",
  "\u5173\u95ED\u81EA\u52A8\u8865\u91C7": "No automatic captures",
  "\u4E0D\u4E3A\u8865\u91C7\u989D\u5916\u5360\u7528 GPU\uFF0C\u4E0D\u5F71\u54CD\u5E38\u89C4\u6D4B\u91CF\u3002\u8865\u91C7\u6388\u6743\u4E0E\u8865\u4E01\u5BA1\u6279\u76F8\u4E92\u72EC\u7ACB\u3002": "No extra GPU time is used for captures. Regular measurements are unaffected. Capture permission and patch approval are independent.",
  "\u4EC5\u5141\u8BB8\u4E00\u6B21\u6295\u5F71\u8865\u91C7": "One projection capture only",
  "\u4EC5\u9650\u5355\u5361 SM120\u3001Qwen3.5 BF16\uFF08\u9690\u85CF\u7EF4\u5EA6 4096\u3001\u4E2D\u95F4\u7EF4\u5EA6 12288\uFF09\u3002S2 \u6279\u6B21\u5F52\u56E0\u8986\u76D6\u7387\u81F3\u5C11 95% \u4E14\u89E3\u7801\u6295\u5F71\u70ED\u70B9\u8FBE\u5230\u521D\u7B5B\u95E8\u69DB\u65F6\uFF0C\u81EA\u52A8\u4F7F\u7528\u672C\u8F6E GPU \u56DE\u653E\u539F\u7248\uFF0C\u6700\u591A\u4E00\u6B21\u3002\u8865\u91C7\u6388\u6743\u4E0E\u8865\u4E01\u5BA1\u6279\u76F8\u4E92\u72EC\u7ACB\u3002": "Requires one SM120 GPU and Qwen3.5 BF16 (hidden size 4096, intermediate size 12288). If S2 batch attribution covers at least 95% and a decode projection hotspot meets the screening threshold, the original version is replayed automatically on this run\u2019s GPU at most once. Capture permission and patch approval are independent.",
  "\u5141\u8BB8 AI \u6309\u9700\u591A\u6B21\u8865\u91C7\uFF08\u63A8\u8350\uFF09": "AI on demand (recommended)",
  "\u4FDD\u7559\u7B26\u5408\u6761\u4EF6\u7684\u4E00\u6B21\u6295\u5F71\u8865\u91C7\u3002\u5355\u5361\u4E14 S2 \u7684 NVTX \u6279\u6B21\u5F52\u56E0\u8986\u76D6\u7387\u81F3\u5C11 95% \u65F6\uFF0CAI \u8FD8\u53EF\u5728\u9884\u7B97\u5185\u5BF9\u524D 100 \u4E2A\u89E3\u7801\u70ED\u70B9\u591A\u6B21\u7533\u8BF7\u8865\u91C7\u3002\u4F18\u5148\u79BB\u7EBF\u5206\u6790\u539F\u8FFD\u8E2A\uFF1B\u8FFD\u8E2A\u7F3A\u5931\u6216\u7533\u8BF7\u72EC\u7ACB\u56DE\u653E\u65F6\uFF0C\u4F7F\u7528\u672C\u8F6E GPU \u56DE\u653E\u539F\u7248\u7684\u5B8C\u6574\u51BB\u7ED3\u8D1F\u8F7D\uFF0C\u65E0\u9700\u518D\u6B21\u786E\u8BA4\uFF0C\u53EF\u80FD\u589E\u52A0\u8017\u65F6\u548C\u8D39\u7528\u3002\u540C\u4E00\u5B9E\u9645\u65B9\u5F0F\u3001\u540C\u4E00\u884C\u7684\u7ED3\u679C\u4F1A\u590D\u7528\uFF0C\u8FDE\u7EED\u4E24\u6B21\u5168\u90E8\u590D\u7528\u5219\u6682\u505C\u5F00\u53D1\u3002\u8865\u91C7\u6388\u6743\u4E0E\u8865\u4E01\u5BA1\u6279\u76F8\u4E92\u72EC\u7ACB\u3002": "Includes one projection capture if eligible. With one GPU and at least 95% S2 NVTX batch attribution coverage, AI can also request multiple captures of the top 100 decode hotspots within budget. The original trace is analyzed offline first. If it is missing or a separate replay is requested, the full frozen workload runs on the original version on this run\u2019s GPU without further confirmation. This can take longer and cost more. Results are reused for the same row and actual capture method. Development pauses after two consecutive requests that reuse all results. Capture permission and patch approval are independent.",
  "\u5DF2\u6388\u6743\uFF08AI \u6309\u9700\u591A\u6B21\uFF09": "Allowed (multiple AI requests on demand)",
  "\u5DF2\u6388\u6743\uFF08\u6700\u591A\u4E00\u6B21\uFF09\xB7 \u4EC5\u6295\u5F71": "Allowed once \xB7 Projection only",
  "\u672A\u6388\u6743": "Not authorized",
  "\u6295\u5F71\u8865\u91C7\u8BC1\u636E\u53EF\u7528": "Projection capture data available",
  "\u6295\u5F71\u8865\u91C7\u672C\u8F6E\u4E0D\u9002\u7528": "Projection capture not applicable to this run",
  "\u521B\u5EFA\u65F6\u81EA\u52A8\u8865\u91C7": "Capture permission at creation",
  "\u6838\u5BF9\u4E2D": "Checking",
  "GPU \u56DE\u653E\u4E2D": "Replaying on GPU",
  "\u5206\u6790\u4E2D": "Analyzing",
  "\u5168\u90E8\u590D\u7528": "All results reused",
  "\u7ED3\u679C\u672A\u77E5": "Result unknown",
  "\u5DF2\u963B\u6B62": "Blocked",
  "\u79BB\u7EBF\u5206\u6790": "Offline analysis",
  "GPU \u56DE\u653E": "GPU replay",
  "\u590D\u7528 1 \u884C": "1 row reused",
  "\u590D\u7528 {0} \u884C": "{0} rows reused",
  "\u6309\u9700\u8865\u91C7 #{0} \xB7 {1}": "On-demand capture #{0} \xB7 {t1}",
  "S2 \u7B2C {0} \u884C \xB7 {1} \u6B21\u8C03\u7528 \xB7 \u6279\u91CF {2} \xB7 \u603B\u8BA1 {3} ms": "S2 row {0} \xB7 Calls: {1} \xB7 Batch size: {2} \xB7 Total: {3} ms",
  "\u8017\u65F6\uFF08\u03BCs\uFF09 \u5747\u503C {0} \xB7 P50 {1} \xB7 P95 {2} \xB7 \u6700\u5927 {3}": "Latency (\u03BCs) \xB7 Mean {0} \xB7 P50 {1} \xB7 P95 {2} \xB7 Max {3}",
  "\u4E0A\u4E0B\u6587\u957F\u5EA6\uFF08\u6700\u5C0F / P50 / \u6700\u5927\uFF09 {0} / {1} / {2}": "Context length (min / P50 / max) {0} / {1} / {2}",
  "\u8BF7\u6C42 #{0} \xB7 \u7B2C {1} \u7248\u8349\u7A3F \xB7 {2}": "Request #{0} \xB7 Draft v{1} \xB7 {t2}",
  "\u8BF7\u6C42 #{0} \xB7 {1}": "Request #{0} \xB7 {t1}",
  "\u7B2C {0} \u7248\u8349\u7A3F": "Draft v{0}",
  "\u7533\u8BF7": "Requested",
  "\u8017\u65F6\u5206\u5E03": "Latency distribution",
  "\u72EC\u7ACB\u56DE\u653E": "Separate replay",
  "\u5B9E\u9645": "Actual",
  "S2 \u70ED\u70B9\u884C\uFF1A{0}": "S2 hotspot rows: {0}",
  "\u539F\u56E0\uFF1A": "Reason: ",
  "\u65B0\u589E\u884C\uFF1A{0} \xB7 \u590D\u7528\u884C\uFF1A{1}": "New rows: {0} \xB7 Reused rows: {1}",
  "\u65B0\u589E\u884C\uFF1A{0}": "New rows: {0}",
  "\u590D\u7528\u884C\uFF1A{0}": "Reused rows: {0}",
  "\u540C\u4E00\u7248\u8349\u7A3F\u53EF\u591A\u6B21\u8BF7\u6C42\uFF0C\u4E0D\u6263\u5F00\u53D1\u6B21\u6570\u3002\u8865\u91C7\u7ED3\u679C\u4EC5\u7528\u4E8E\u5B9A\u4F4D\u70ED\u70B9\uFF0C\u4E0D\u4EE3\u8868\u63D0\u901F\u3002": "Each draft can request multiple captures without using up development attempts. Captures help locate hotspots; they do not demonstrate a speedup.",
  "\u6309\u9700\u8865\u91C7\u8BB0\u5F55 \xB7 1 \u6B21\u8BF7\u6C42": "On-demand captures \xB7 1 request",
  "\u6309\u9700\u8865\u91C7\u8BB0\u5F55 \xB7 {0} \u6B21\u8BF7\u6C42": "On-demand captures \xB7 {0} requests",
  "AGH \u81EA\u4E3B\u5F00\u53D1\u9700\u8981\u6258\u7BA1 SSH\u3002\u8BF7\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883\u300D\u521D\u59CB\u5316\u5DE5\u4F5C\u533A\u5E76\u542F\u7528 L3\u3002": "AGH autonomous development requires managed SSH. Initialize the workspace and enable L3 in Server setup.",
  "\u4EC5 AGH \u6240\u6709\u8005\u53EF\u4F7F\u7528 AGH \u6A21\u578B\u81EA\u4E3B\u5F00\u53D1\u3002": "Only the AGH owner can use an AGH model for autonomous development.",
  "\u5982\u9700\u81EA\u4E3B\u5F00\u53D1\uFF0C\u8BF7\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883\u300D\u6D4B\u8BD5\u5E76\u4FDD\u5B58 AGH \u6A21\u578B\u3002": "For autonomous development, test and save the AGH model in Server setup.",
  "OpenCode \u5728 SSH \u6A21\u5F0F\u4E0B\u4EC5\u652F\u6301\u590D\u6838\uFF0C\u4E0D\u80FD\u81EA\u4E3B\u5F00\u53D1\u65B0\u8865\u4E01\u3002\u8BF7\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883\u300D\u542F\u7528\u6258\u7BA1 SSH \u548C AGH \u52A9\u624B\uFF0C\u6216\u6539\u7528\u540C\u673A Linux \u4E0A\u7684 OpenCode\u3002": "Over SSH, OpenCode can review patches but cannot develop new ones. Enable managed SSH and the AGH assistant in Server setup, or use OpenCode on the same Linux machine.",
  "\u914D\u7F6E\u6258\u7BA1 SSH": "Set up managed SSH",
  "\u6309\u672C\u8F6E\u5B9E\u6D4B\u70ED\u70B9\u67E5\u9605\u516C\u5F00\u8D44\u6599\uFF0C\u7F16\u5199\u65B0\u8865\u4E01\uFF0C\u53EA\u4E0E\u539F\u7248\u5BF9\u6BD4\u3002\u8865\u4E01\u5BA1\u6279\u4E0D\u66FF\u4EE3\u6B63\u5F0F\u9A8C\u6536\u3002": "AGH researches public sources using this run\u2019s measured hotspots, writes a new patch, and compares it only with the original. Patch approval does not replace formal validation.",
  "\u540C\u673A Linux \u4E0A\u7684 OpenCode \u53EF\u6309\u672C\u8F6E\u70ED\u70B9\u67E5\u9605\u516C\u5F00\u8D44\u6599\uFF0C\u7F16\u5199\u65B0\u8865\u4E01\u5E76\u4E0E\u539F\u7248\u5BF9\u6BD4\u3002\u5F00\u53D1\u65F6\u53EF\u80FD\u5411\u6A21\u578B\u670D\u52A1\u53D1\u9001\u6846\u67B6\u6E90\u7801\u3002": "On the same Linux machine, OpenCode can research public sources using this run\u2019s hotspots, write a new patch, and compare it with the original. It may send framework source code to the model service during development.",
  "\u5019\u9009\u5305 SHA-256\uFF1A{0}": "Candidate package SHA-256: {0}",
  "\u67E5\u770B\u7B2C {0} \u7248\u4EE3\u7801": "View code for v{0}",
  "\u8BFB\u53D6\u5931\u8D25\uFF1A{0}\u3002\u6536\u8D77\u540E\u91CD\u65B0\u5C55\u5F00\u53EF\u91CD\u8BD5\u3002": "Could not load: {t0}. Collapse and reopen to retry.",
  "\u6388\u6743\u65F6\u95F4": "Approved at",
  "\u81EA\u52A8\u5BA1\u6279\uFF08\u4EC5\u672C\u6B21\u5B9E\u9A8C\uFF09": "Auto-approve for this experiment only",
  "\u9010\u7248\u4EBA\u5DE5\u5BA1\u6279": "Manual approval for each version",
  "\u81EA\u52A8\u63A8\u8FDB\u4E0A\u9650 1 \u5C0F\u65F6": "Automatic progression limit: 1 hour",
  "\u81EA\u52A8\u63A8\u8FDB\u4E0A\u9650 {0} \u5C0F\u65F6": "Automatic progression limit: {0} hours",
  "\u5BA1\u6279 SHA-256\uFF1A{0}": "Approval SHA-256: {0}",
  "\u5386\u53F2\u8865\u4E01": "Archived patch",
  "\u5F53\u524D\u5F85\u5BA1\u6279\u8865\u4E01": "Patch awaiting approval",
  "\u5DF2\u63D0\u4EA4\u8865\u4E01": "Submitted patch",
  "\u672A\u63D0\u4EA4\u7684\u8349\u7A3F": "Unsubmitted draft",
  "\u6B63\u5728\u6838\u5BF9\u6700\u65B0\u5BA1\u6279\u72B6\u6001\u3002": "Checking the latest approval status.",
  "\u4EC5 AGH \u6240\u6709\u8005\u53EF\u5BA1\u6279\u8865\u4E01\u3002": "Only the AGH owner can approve patches.",
  "\u5F53\u524D\u914D\u7F6E\u4E0D\u652F\u6301\u6B64\u5B9E\u9A8C\uFF0C\u8BF7\u6062\u590D\u5B9E\u9A8C\u4F7F\u7528\u7684 AGH \u6A21\u578B\u548C\u670D\u52A1\u5668\u3002": "This experiment needs its original settings. Restore the AGH model and server it used.",
  "\u672A\u6536\u5230\u6709\u6548\u7684\u8865\u4E01\u6458\u8981\uFF0C\u65E0\u6CD5\u5BA1\u6279\u3002": "Cannot approve without a valid patch digest.",
  "\u5DF2\u63D0\u4EA4\u51B3\u5B9A\uFF0C\u6B63\u5728\u7B49\u5F85\u72B6\u6001\u66F4\u65B0\u3002": "Decision submitted. Waiting for a status update.",
  "\u672A\u6536\u5230\u5B8C\u6574\u65B9\u6848\u548C\u4EE3\u7801\uFF0C\u53EA\u80FD\u62D2\u7EDD\u6B64\u7248\u672C\u3002": "The plan or code is incomplete. You can only reject this version.",
  "\u672A\u6536\u5230\u6709\u6548\u5BA1\u6279\u56DE\u6267\uFF0C\u8BF7\u5237\u65B0\u540E\u6838\u5BF9\u3002": "No valid approval receipt was received. Refresh to check the status."
};

// src/locales/console.js
var console_default3 = {
  "\u5B9E\u9A8C\u4EFB\u52A1": "Experiments",
  "\u67E5\u770B\u5386\u53F2\u7248\u672C": "Version history",
  "\u5237\u65B0\u5386\u53F2\u7248\u672C": "Refresh versions",
  "\u5B9E\u9A8C\u7248\u672C": "Experiment version",
  "\u5F53\u524D\u5DE5\u4F5C\u533A": "Current workspace",
  "\u5386\u53F2\u7248\u672C": "Past version",
  "\u53EA\u8BFB": "Read-only",
  "\u5386\u53F2\u7248\u672C\u53EA\u8BFB": "Past versions are read-only",
  "\u5386\u53F2\u7248\u672C\u53EA\u8BFB\u3002": "Past versions are read-only.",
  "\u672A\u9A8C\u8BC1\u4E0E\u5F53\u524D\u6267\u884C\u73AF\u5883\u517C\u5BB9\uFF0C\u4E0D\u80FD\u7EED\u8DD1\u6216\u5BA1\u6279\u3002": "Compatibility with the current environment is unverified. You cannot resume or approve this experiment.",
  "\u5F53\u524D L3 \u5DE5\u4F5C\u533A\u5C1A\u672A\u9A8C\u8BC1\uFF0C\u4EC5\u53EF\u67E5\u770B\u3002\u8BF7\u5728\u670D\u52A1\u5668\u73AF\u5883\u91CD\u65B0\u68C0\u6D4B\u5E76\u521D\u59CB\u5316\u3002": "This L3 workspace is read-only until verified. Run the checks again and initialize it in Server setup.",
  "\u6B63\u5728\u67E5\u627E\u5F53\u524D\u7528\u6237\u7684\u5386\u53F2\u5B9E\u9A8C\u2026": "Looking for your past experiments\u2026",
  "\u5207\u6362\u7248\u672C\u67E5\u770B\u5386\u53F2\u8BB0\u5F55\uFF0C\u4E0D\u5F71\u54CD\u5F53\u524D\u4EFB\u52A1\u3002": "Switch versions to view past experiments without affecting current tasks.",
  "\u5F53\u524D\u5DE5\u4F5C\u533A\u6682\u65E0\u5176\u4ED6\u7248\u672C\u3002": "No other versions in this workspace.",
  "\u672A\u80FD\u8BFB\u53D6\u5386\u53F2\u7248\u672C\uFF1A{0}": "Could not load past versions: {t0}",
  "\u5B9E\u9A8C\u4EFB\u52A1\u5217\u8868": "Experiment list",
  "\u6B63\u5728\u8BFB\u53D6\u4EFB\u52A1\u2026": "Loading tasks\u2026",
  "\u52A0\u8F7D\u66F4\u591A\u5B9E\u9A8C": "Load more experiments",
  "\u8BFB\u53D6\u66F4\u591A\u5B9E\u9A8C\u5931\u8D25\uFF1A{0}": "Could not load more experiments: {t0}",
  "\u5237\u65B0\u4EFB\u52A1\u5217\u8868": "Refresh task list",
  "\u6B63\u5728\u8BFB\u53D6\u5B9E\u9A8C\u914D\u7F6E\u2026": "Loading experiment settings\u2026",
  "\u8BFB\u53D6\u4E2D\u2026": "Loading\u2026",
  "\u6B64\u7248\u672C\u6CA1\u6709\u53EF\u67E5\u770B\u7684\u5B9E\u9A8C\u3002": "No experiments to view in this version.",
  "\u8FD8\u6CA1\u6709\u5B9E\u9A8C\u4EFB\u52A1\u3002": "No experiments yet.",
  "PAA \u5B9E\u9A8C": "PAA experiment",
  "\u6B64\u5B9E\u9A8C\u7531 API \u4EFB\u52A1\u7BA1\u7406\uFF0C\u4EC5\u4F9B\u67E5\u770B\u3002\u8BF7\u5728\u300CAPI \u4EFB\u52A1\u300D\u4E2D\u5BA1\u6279\u6216\u53D6\u6D88\u3002": "This experiment is read-only here. Approve or cancel it in API tasks.",
  "\u5220\u9664\u4EFB\u52A1": "Delete task",
  "\u5220\u9664\u4EFB\u52A1 {0}\uFF1F\u4EFB\u52A1\u5C06\u4ECE\u63A7\u5236\u53F0\u79FB\u9664\uFF0C\u5B9E\u9A8C\u6570\u636E\u4F1A\u4FDD\u7559\u3002": "Delete task {0}? This removes it from the console but keeps the experiment data.",
  "\u4EFB\u52A1\u5DF2\u5220\u9664\u3002": "Task deleted.",
  "\u4EFB\u52A1\u8FD0\u884C\u4E2D\uFF0C\u8BF7\u6682\u7F13\u5347\u7EA7\u63D2\u4EF6\u3002": "Wait until the task finishes before updating the plugin.",
  "\u5B9E\u9A8C\u9636\u6BB5": "Experiment stages",
  "\u9636\u6BB5\u8BE6\u60C5": "Stage details",
  "\u65B0\u5EFA\u6DF1\u5EA6\u4F18\u5316\u5B9E\u9A8C": "New deep optimization experiment",
  "\u6A21\u578B\u4E0E\u7248\u672C": "Model and version",
  "GPU \u5F20\u6570": "GPU count",
  "\u5B9E\u9A8C\u670D\u52A1\u5668\u4E0A\u7684\u6A21\u578B\u7EDD\u5BF9\u8DEF\u5F84": "Absolute model path on the experiment server",
  "GPU \u5F20\u6570\u8BF7\u586B\u5199\u6B63\u6574\u6570\u3002": "Enter a positive integer for the GPU count.",
  "\u6B63\u5728\u670D\u52A1\u5668\u4E0A\u68C0\u67E5\u6743\u91CD\u548C GPU\u2026": "Checking model weights and GPUs on the server\u2026",
  "\u5F53\u524D\u6CA1\u6709\u8DB3\u591F\u7684\u53EF\u7528 GPU\u3002": "Not enough GPUs are available.",
  "\u670D\u52A1\u5668\u5F53\u524D\u65E0\u6CD5\u8FD0\u884C AI \u81EA\u4E3B\u5F00\u53D1\uFF0C\u6682\u4E0D\u80FD\u63D0\u4EA4\u4EFB\u52A1\u3002\u542F\u7528\u540E\u8BF7\u91CD\u65B0\u68C0\u67E5\u3002": "This server cannot run autonomous AI development. Enable it and check again before submitting the task.",
  "\u91CD\u65B0\u68C0\u67E5": "Check again",
  "\u63D0\u4EA4\u68C0\u67E5\u4E0A\u9650\uFF081\u20135 \u6B21\uFF09": "Submission limit (1\u20135 checks)",
  "\u5B9E\u9A8C\u65F6\u9650\uFF081\u201324 \u5C0F\u65F6\uFF09": "Time limit (1\u201324 hours)",
  "\u786E\u8BA4\u6682\u505C\u6216\u81EA\u52A8\u63A8\u8FDB\u56E0\u62A5\u9519\u505C\u6B62\u540E\u4E0D\u518D\u8BA1\u65F6\uFF0C\u7EE7\u7EED\u8FD0\u884C\u65F6\u6CBF\u7528\u5269\u4F59\u65F6\u9650\u3002\u7B49\u5F85\u5BA1\u6279\u4ECD\u8BA1\u65F6\u3002\u5230\u671F\u4E0D\u518D\u63A8\u8FDB\uFF0C\u4E0D\u4F1A\u5F3A\u5236\u7EC8\u6B62\u5DF2\u5F00\u59CB\u7684\u6B63\u5F0F GPU \u6D4B\u91CF\u3002\u6A21\u578B\u8C03\u7528\u548C GPU \u8FD0\u884C\u53EF\u80FD\u4EA7\u751F\u8D39\u7528\u3002": "The timer stops when a pause is confirmed or an error halts automation. Resuming uses the time left. Time spent waiting for approval counts. At the limit, no new steps start, but formal GPU measurements already in progress can finish. Model calls and GPU usage may incur charges.",
  "\u4EBA\u5DE5\u5BA1\u6279 \xB7 \u9010\u7248\u786E\u8BA4\u540E\u5B9E\u6D4B": "Manual \xB7 Approve each version before testing",
  "\u81EA\u52A8\u5BA1\u6279 \xB7 \u4EC5\u672C\u6B21\u5B9E\u9A8C": "Automatic \xB7 This experiment only",
  "AGH \u6A21\u578B \xB7": "AGH model \xB7",
  "\u6211\u6709\u6743\u5E76\u540C\u610F\u5C06\u672C\u6B21\u5B9E\u9A8C\u76F8\u5173\u7684\u6846\u67B6\u6E90\u7801\u3001\u5B9E\u9A8C\u6458\u8981\u548C\u6A21\u578B\u5143\u6570\u636E\u53D1\u9001\u7ED9 AGH \u6240\u7528\u7684\u6A21\u578B\u670D\u52A1\u3002": "I have permission and agree to send the framework source code, experiment summary, and model metadata for this experiment to the model service used by AGH.",
  "\u6211\u6388\u6743\u4EC5\u672C\u6B21\u5B9E\u9A8C\u5728\u9759\u6001\u6821\u9A8C\u901A\u8FC7\u540E\uFF0C\u65E0\u9700\u9010\u7248\u786E\u8BA4\uFF0C\u4EE5 SSH \u767B\u5F55\u7528\u6237\u7684\u6743\u9650\u5728 GPU \u670D\u52A1\u5668\u6267\u884C\u751F\u6210\u7684\u4EE3\u7801\uFF0C\u5931\u8D25\u65F6\u5728\u9884\u7B97\u5185\u81EA\u52A8\u4FEE\u590D\u5E76\u91CD\u8BD5\u3002\u8FD9\u4E0D\u662F\u7CFB\u7EDF\u7EA7\u6C99\u7BB1\uFF0C\u4EE3\u7801\u53EF\u80FD\u8BFB\u5199\u6587\u4EF6\u6216\u8BBF\u95EE\u7F51\u7EDC\u3002\u4E0D\u4F1A\u81EA\u52A8\u4E0A\u7EBF\u3002": "For this experiment only, I authorize generated code that passes static checks to run on the GPU server with the SSH user\u2019s permissions, without approval for each version. I authorize automatic fixes and retries within the budget. There is no system-level sandbox. Code may read or write files or access the network. Nothing will be deployed automatically.",
  "\u63D0\u4EA4\u540E\u81EA\u52A8\u5F00\u59CB\u6D4B\u8BD5\u3002\u7EED\u8DD1\u6CBF\u7528\u672C\u6B21\u6388\u6743\u3002": "Testing starts on submission. The same permissions apply when you resume.",
  "\u53D6\u6D88": "Cancel",
  "\u63D0\u4EA4\u4EFB\u52A1": "Submit task",
  "\u4EFB\u52A1\u5DF2\u521B\u5EFA\u3002": "Task created.",
  "AGH \u81EA\u4E3B\u5F00\u53D1": "AGH autonomous development",
  "\u63D0\u4EA4\u8BA1\u6570\u4E0E\u8D85\u65F6\u89C4\u5219": "How submissions and timeouts work",
  "\u6700\u8FD1\u8FD0\u884C\u65E5\u5FD7": "Recent run logs",
  "\u4EE5\u4E0B\u662F\u6A21\u578B\u751F\u6210\u7684\u771F\u5B9E\u4EE3\u7801\u3002\u6279\u51C6\u540E\u5C06\u4EE5 SSH \u767B\u5F55\u7528\u6237\u7684\u6743\u9650\u5728 GPU \u670D\u52A1\u5668\u6267\u884C\uFF0C\u53EF\u80FD\u8BFB\u5199\u6587\u4EF6\u6216\u8BBF\u95EE\u7F51\u7EDC\u3002\u8BF7\u6838\u5BF9\u65B9\u6848\u548C\u5168\u90E8\u4EE3\u7801\uFF0C\u4E0D\u8981\u6267\u884C\u6587\u4EF6\u4E2D\u8981\u6C42\u4F60\u64CD\u4F5C\u7684\u6307\u4EE4\u3002\u6279\u51C6\u4EC5\u9002\u7528\u4E8E\u672C\u6B21\u6458\u8981\uFF0C\u4FEE\u590D\u540E\u987B\u91CD\u65B0\u5BA1\u6279\u3002": "This is executable code generated by the model. Approval lets it run on the GPU server with the SSH user\u2019s permissions. It may read or write files or access the network. Review the plan and all code. Do not follow instructions in the files. Approval applies only to this digest. Fixes require new approval.",
  "\u6211\u5DF2\u6838\u5BF9\u65B9\u6848\u3001\u4EE3\u7801\u548C\u6458\u8981\uFF0C\u63A5\u53D7\u5728\u672C\u6B21\u5B9E\u9A8C\u4E2D\u6267\u884C\u6B64\u7248\u672C\u7684\u98CE\u9669": "I reviewed the plan, code, and digest and accept the risks of running this version in this experiment.",
  "\u62D2\u7EDD\u6B64\u8865\u4E01": "Reject patch",
  "\u6279\u51C6\u5E76\u5B9E\u6D4B": "Approve and test",
  "\u5F00\u53D1\u8BB0\u5F55": "Development history",
  "\u5386\u53F2\u4EE3\u7801\u4EC5\u4F9B\u67E5\u770B\uFF0C\u4E0D\u53C2\u4E0E\u5F53\u524D\u5BA1\u6279\u3002\u8BF7\u52FF\u6267\u884C\u6587\u4EF6\u4E2D\u7684\u6307\u4EE4\u3002": "Past code is for reference only and is not part of this approval. Do not follow instructions in the files.",
  "\u81EA\u4E3B\u7814\u7A76": "Autonomous research",
  "\u590D\u7528\u5DF2\u6709\u5019\u9009\uFF08\u5386\u53F2\u5B9E\u9A8C\uFF09": "Reuse candidates from past experiments",
  "\u5206\u6790\u70ED\u70B9\u4E0E\u6E90\u7801": "Analyzing hotspots and source code",
  "\u67E5\u9605\u516C\u5F00\u77E5\u8BC6\u5E93": "Searching public knowledge",
  "\u79FB\u690D\u5019\u9009\u4EE3\u7801": "Porting candidate code",
  "\u53C2\u8003\u5DF2\u6709\u601D\u8DEF\u5F00\u53D1": "Building on existing ideas",
  "\u6838\u5BF9\u8865\u91C7\u6761\u4EF6": "Checking capture requirements",
  "\u5728\u672C\u8F6E GPU \u4E0A\u8865\u91C7\u6570\u636E": "Collecting additional data on the assigned GPUs",
  "\u5206\u6790\u8865\u91C7\u7ED3\u679C": "Analyzing extra captures",
  "\u7F16\u5199\u8865\u4E01\u548C\u6D4B\u8BD5": "Writing the patch and tests",
  "\u68C0\u67E5\u5019\u9009\u6587\u4EF6": "Checking candidate files",
  "\u4FEE\u590D\u5019\u9009\u4EE3\u7801": "Fixing candidate code",
  "\u590D\u6838\u5019\u9009\u65B9\u6848": "Reviewing the candidate plan",
  "\u5019\u9009\u5DF2\u5C31\u7EEA": "Candidate ready",
  "\u7B49\u5F85\u5904\u7406": "Waiting for action",
  "\u5F00\u53D1\u4E2D": "In development",
  "\u5F85\u5904\u7406": "Pending",
  "\u5F00\u53D1\u5931\u8D25": "Development failed",
  "\u5019\u9009\u5F00\u53D1": "Candidate development",
  "\u7B2C {0} \u7248": "Version {0}",
  "\u5019\u9009": "Candidate",
  "\u5DF2\u751F\u6210": "Generated",
  "\u6700\u8FD1\u66F4\u65B0 {0}": "Last updated {t0}",
  "\u5916\u90E8\u53C2\u8003 {0} \u6761": "External references: {0}",
  "\u51BB\u7ED3\u4E0E\u5192\u70DF": "Freeze and smoke test",
  "\u57FA\u7EBF\u6D4B\u91CF": "Baseline measurement",
  "\u6027\u80FD\u5206\u6790": "Profiling",
  "\u5019\u9009\u7B5B\u9009": "Candidate screening",
  "\u8865\u4E01\u5F00\u53D1": "Patch development",
  "\u6027\u80FD\u5BF9\u6BD4": "Performance comparison",
  "\u8D28\u91CF\u9A8C\u6536": "Quality review",
  "\u5F15\u64CE\u4EA4\u4ED8": "Engine delivery",
  "\u8865\u4E01\u4EA4\u4ED8": "Patch delivery",
  "AI \u81EA\u4E3B\u7814\u7A76": "Autonomous AI research",
  "\u8865\u4E01\u9A8C\u8BC1": "Patch validation",
  "S0 \u51BB\u7ED3\u4E0E\u5192\u70DF": "S0 Freeze and smoke test",
  "S1 \u57FA\u7EBF\u6D4B\u91CF": "S1 Baseline measurement",
  "S2 \u6027\u80FD\u5206\u6790": "S2 Profiling",
  "S3 \u5019\u9009\u7B5B\u9009": "S3 Candidate screening",
  "S3 AI \u81EA\u4E3B\u7814\u7A76": "S3 Autonomous AI research",
  "S4 \u8865\u4E01\u5F00\u53D1": "S4 Patch development",
  "S4 \u8865\u4E01\u9A8C\u8BC1": "S4 Patch validation",
  "S5 \u6027\u80FD\u5BF9\u6BD4": "S5 Performance comparison",
  "S6 \u8D28\u91CF\u9A8C\u6536": "S6 Quality review",
  "S7 \u5F15\u64CE\u4EA4\u4ED8": "S7 Engine delivery",
  "S7 \u8865\u4E01\u4EA4\u4ED8": "S7 Patch delivery",
  "{0}\uFF0C\u5DF2\u5B8C\u6210": "{t0}, completed",
  "\u6B63\u5728\u6682\u505C\uFF0C\u7B49\u5F85\u672C\u6B21\u6D4B\u91CF\u7ED3\u675F": "Pausing after the current measurement",
  "\u6B63\u5728\u6682\u505C": "Pausing",
  "\u5DF2\u6682\u505C": "Paused",
  "\u5F85\u6267\u884C": "Pending",
  "\u5DF2\u6392\u961F": "Queued",
  "\u8FD0\u884C\u4E2D": "Running",
  "\u5F85\u786E\u8BA4": "Awaiting confirmation",
  "\u5DF2\u505C\u6B62": "Stopped",
  "\u6267\u884C\u5931\u8D25": "Execution failed",
  "\u5DF2\u4E2D\u65AD": "Interrupted",
  "\u5019\u9009\u5DF2\u7ED3\u675F": "Candidate closed",
  "\u5DF2\u5B8C\u6210": "Completed",
  "\u5DF2\u8DF3\u8FC7": "Skipped",
  "\u672A\u5F00\u59CB": "Not started",
  "\u5F85\u7EE7\u7EED": "Awaiting resume",
  "\u9700\u68C0\u67E5": "Needs review",
  "\u5F53\u524D\u6B65\u9AA4": "Current step",
  "\u5F85\u5BA1\u6279": "Awaiting approval",
  "\u9A8C\u6536\u901A\u8FC7": "Accepted",
  "\u9A8C\u6536\u672A\u901A\u8FC7": "Not accepted",
  "\u5F85\u6838\u5BF9": "Needs review",
  "\u5F85\u786E\u8BA4 S0 \u65B9\u6848": "Awaiting S0 plan confirmation",
  "\u5F85\u6838\u5BF9\u5192\u70DF\u7ED3\u679C": "Awaiting smoke test review",
  "\u5F85\u57FA\u7EBF\u9A8C\u6536": "Awaiting baseline review",
  "\u5F85\u767B\u8BB0\u9A8C\u6536": "Awaiting review registration",
  "\u5F85\u91CD\u65B0\u914D\u7F6E": "Awaiting reconfiguration",
  "\u5F85\u9009\u5019\u9009": "Awaiting candidate selection",
  "\u5F85\u6838\u5BF9 S2 \u4EA7\u7269": "Awaiting S2 artifact review",
  "\u5F85\u590D\u6838 S3 \u5019\u9009": "Awaiting S3 candidate review",
  "\u5F85\u786E\u8BA4\u5E76\u767B\u8BB0 S3": "Awaiting S3 confirmation and registration",
  "\u5F85\u767B\u8BB0 S5": "Awaiting S5 registration",
  "\u6D4B\u91CF\u5B8C\u6210 \xB7 \u5F85\u673A\u5236\u6838\u5BF9": "Measurements complete \xB7 Awaiting mechanism review",
  "\u5F85\u6838\u5BF9 S5 \u4E2D\u65AD\u72B6\u6001": "Awaiting S5 interruption review",
  "\u5F85\u4EBA\u5DE5\u6838\u5BF9 S5 \u673A\u5236": "Awaiting manual S5 mechanism review",
  "S3 \u53EF\u63A5\u7EED\u5F00\u53D1": "S3 development can resume",
  "S3 \u7B49\u5F85 AI \u5F00\u53D1": "S3 awaiting AI development",
  "S3 \u6682\u65E0\u9002\u914D\u8865\u4E01": "No compatible S3 patch yet",
  "\u81EA\u52A8\u63A8\u8FDB\u5DF2\u505C\u6B62": "Automation stopped",
  "\u8FD0\u884C\u65F6\u8865\u4E01\u53EF\u4E0B\u8F7D": "Runtime patch ready to download",
  "\u62A5\u544A\u5B8C\u6210 \xB7 \u8865\u4E01\u53EF\u4E0B\u8F7D": "Report complete \xB7 Patch ready to download",
  "\u62A5\u544A\u5B8C\u6210 \xB7 \u6682\u65E0\u5339\u914D\u8865\u4E01": "Report complete \xB7 No matching patch yet",
  "\u5931\u8D25\u62A5\u544A\u5DF2\u767B\u8BB0": "Failure report recorded",
  "\u957F\u4E0A\u4E0B\u6587\u63A2\u9488\u8FD0\u884C\u4E2D": "Running long-context probes",
  "\u6B63\u5728\u767B\u8BB0\u8D28\u91CF\u7ED3\u679C": "Recording quality results",
  "\u6B63\u5728\u6C47\u603B\u7B54\u9898\u7ED3\u679C": "Compiling answer results",
  "\u51C6\u5907\u8D28\u91CF\u9A8C\u6536": "Preparing quality review",
  "\u673A\u5236\u6838\u5BF9\u4E2D": "Verifying the speedup mechanism",
  "\u539F\u7248": "Original",
  "\u8865\u4E01\u7248": "Patched",
  "\u5DF2\u5B8C\u6210 {0}/{1} \u6B21 \xB7 \u6B63\u5728\u6C47\u603B\u7ED3\u679C": "{0}/{1} tests complete \xB7 Compiling results",
  "\u7B2C {0}/{1} \u6B21\u6D4B\u8BD5\u4E2D\uFF08{2}\uFF09\xB7 \u5DF2\u5B8C\u6210 {3} \u6B21": "Running test {0}/{1} ({t2}) \xB7 {3} complete",
  "\u6027\u80FD\u6D4B\u8BD5\u51C6\u5907\u4E2D \xB7 \u5DF2\u5B8C\u6210 {0}/{1} \u6B21": "Preparing performance tests \xB7 {0}/{1} complete",
  "\u7B2C {0}/{1} \u8F6E\u5DF2\u6682\u505C": "Round {0}/{1} paused",
  "\u7B2C {0}/{1} \u8F6E\u5DF2\u6682\u505C \xB7 {2}": "Round {0}/{1} paused \xB7 {t2}",
  "\u7D2F\u8BA1\u8FD0\u884C {0} \u5206\u949F": "Total runtime: {0} min",
  "\u7D2F\u8BA1\u8FD0\u884C\u4E0D\u5230 1 \u5206\u949F": "Total runtime: under 1 min",
  "\u539F\u7248\u6027\u80FD\u6D4B\u8BD5": "Original performance test",
  "\u539F\u7248\u6027\u80FD\u6D4B\u8BD5 \xB7 {0}": "Original performance test \xB7 {t0}",
  "\u5DF2\u8FD0\u884C {0} \u5206\u949F": "Elapsed: {0} min",
  "\u5DF2\u8FD0\u884C\u4E0D\u5230 1 \u5206\u949F": "Elapsed: under 1 min",
  "\u7B2C {0}/{1} \u8F6E\u6D4B\u8BD5\u4E2D": "Running round {0}/{1}",
  "\u7B2C {0}/{1} \u8F6E\u6D4B\u8BD5\u4E2D \xB7 {2}": "Running round {0}/{1} \xB7 {t2}",
  "\u51C6\u5907\u7B2C {0}/{1} \u8F6E": "Preparing round {0}/{1}",
  "\u5DF2\u5B8C\u6210 {0}/{1} \u8F6E": "{0}/{1} rounds complete",
  "\u7B2C {0}/{1} \u8F6E\u6D4B\u8BD5\u4E2D\uFF08{2}\uFF09": "Running round {0}/{1} ({t2})",
  "\u7B2C {0}/{1} \u8F6E\u6D4B\u8BD5\u4E2D\uFF08{2}\uFF09 \xB7 {3}": "Running round {0}/{1} ({t2}) \xB7 {t3}",
  "\u51C6\u5907\u7B2C {0}/{1} \u8F6E\u7B54\u9898": "Preparing question round {0}/{1}",
  "\u7B2C {0}/{1} \u8F6E\u7B54\u9898\u4E2D\uFF08{2}\uFF09\xB7 {3}": "Answering questions in round {0}/{1} ({t2}) \xB7 {t3}",
  "\u5B9E\u9A8C\u7528\u65F6 {0} \u5C0F\u65F6 {1} \u5206\u949F / {2} \u5C0F\u65F6": "Elapsed: {0} h {1} min / {2} h",
  "\u5B9E\u9A8C\u7528\u65F6 {0} \u5C0F\u65F6 {1} \u5206\u949F / {2} \u5C0F\u65F6 \xB7 \u8BA1\u65F6\u5DF2\u6682\u505C": "Elapsed: {0} h {1} min / {2} h \xB7 Timer paused",
  "\u5B9E\u9A8C\u7528\u65F6 \u4E0D\u5230 1 \u5206\u949F / {0} \u5C0F\u65F6": "Elapsed: under 1 min / {0} h",
  "\u5B9E\u9A8C\u7528\u65F6 \u4E0D\u5230 1 \u5206\u949F / {0} \u5C0F\u65F6 \xB7 \u8BA1\u65F6\u5DF2\u6682\u505C": "Elapsed: under 1 min / {0} h \xB7 Timer paused",
  "\u9009\u62E9\u6D4B\u8BD5\u96C6": "Select test set",
  "\u56FA\u5B9A\u6A21\u578B\u548C\u6D4B\u8BD5\u914D\u7F6E": "Freeze the model and test settings",
  "\u5192\u70DF\u6D4B\u8BD5 \xB7 {0} \u6761\u8BF7\u6C42": "Smoke test \xB7 Requests: {0}",
  "\u53D1\u9001\u8BF7\u6C42\uFF0C\u68C0\u67E5\u6A21\u578B\u80FD\u5426\u6B63\u5E38\u56DE\u590D": "Send requests to check model responses",
  "\u6392\u961F\u8FDB\u7A0B\u5DF2\u505C\u6B62": "Queue process stopped",
  "\u7B49\u5F85 9B \u5B8C\u6210 S7 \u9A8C\u6536": "Waiting for 9B to finish S7 review",
  "\u590D\u6838\u5192\u70DF\u7ED3\u679C": "Review smoke test results",
  "\u6D4B\u539F\u7248\u7B54\u9898\u6B63\u786E\u7387": "Measure original model accuracy",
  "\u6838\u5BF9\u6027\u80FD\u6CE2\u52A8\u548C\u6B63\u786E\u7387": "Review performance variation and accuracy",
  "\u767B\u8BB0\u57FA\u7EBF\u7ED3\u679C": "Record baseline results",
  "\u8BB0\u5F55 GPU \u5404\u9879\u64CD\u4F5C\u7684\u8017\u65F6": "Record GPU operation timings",
  "\u8BB0\u5F55\u6BCF\u6279\u8BF7\u6C42\u7684\u6267\u884C\u60C5\u51B5": "Log execution for each request batch",
  "\u627E\u51FA\u6700\u8017\u65F6\u7684\u64CD\u4F5C": "Identify the slowest operations",
  "\u767B\u8BB0\u5206\u6790\u7ED3\u679C": "Record profiling results",
  "\u7B5B\u67E5 {0} \u4E2A\u70ED\u70B9": "Screen hotspots: {0}",
  "\u7B5B\u67E5\u8017\u65F6\u70ED\u70B9": "Screen performance hotspots",
  "\u590D\u6838\u53EF\u7528\u7684\u4F18\u5316\u65B9\u6848": "Review available optimizations",
  "\u767B\u8BB0\u5019\u9009\u65B9\u6848": "Record candidate plans",
  "\u51C6\u5907\u8865\u4E01\u548C\u6D4B\u8BD5\u73AF\u5883": "Prepare the patch and test environment",
  "\u5355\u72EC\u6D4B\u4F18\u5316\u524D\u540E\u7684\u7B97\u5B50\u901F\u5EA6": "Benchmark the operator before and after optimization in isolation",
  "\u52A0\u8F7D\u8865\u4E01\uFF0C\u68C0\u67E5\u63A8\u7406\u548C\u5B9E\u9645\u547D\u4E2D\u60C5\u51B5": "Load the patch and verify that inference uses it",
  "\u767B\u8BB0\u8865\u4E01\u548C\u6D4B\u8BD5\u7ED3\u679C": "Record the patch and test results",
  "\u56FA\u5B9A\u5BF9\u6BD4\u65B9\u6848": "Freeze the comparison plan",
  "\u4EA4\u66FF\u6D4B\u8BD5\u539F\u7248\u548C\u8865\u4E01\u7248": "Alternate original and patched tests",
  "\u4EA4\u66FF\u6D4B\u8BD5\u539F\u7248\u548C\u8865\u4E01\u7248 \xB7 {0}/{1} \u8F6E": "Alternate original and patched tests \xB7 {0}/{1} rounds",
  "\u6C47\u603B\u6307\u6807\uFF0C\u5224\u65AD\u6027\u80FD\u662F\u5426\u8FBE\u6807": "Compile metrics and check performance criteria",
  "\u6027\u80FD\u901A\u8FC7": "Performance passed",
  "\u6027\u80FD\u672A\u901A\u8FC7": "Performance failed",
  "\u6838\u5BF9\u52A0\u901F\u662F\u5426\u6765\u81EA\u8865\u4E01": "Verify that the patch caused the speedup",
  "\u767B\u8BB0\u6027\u80FD\u7ED3\u8BBA": "Record the performance verdict",
  "\u56FA\u5B9A\u9A8C\u6536\u9898\u76EE": "Freeze evaluation questions",
  "\u5BF9\u6BD4\u4E24\u7248\u7B54\u9898\u6B63\u786E\u7387": "Compare accuracy across versions",
  "\u5BF9\u6BD4\u4E24\u7248\u7B54\u9898\u6B63\u786E\u7387 \xB7 {0}/{1} \u8F6E": "Compare accuracy across versions \xB7 {0}/{1} rounds",
  "\u68C0\u67E5\u957F\u6587\u672C\u63A8\u7406": "Check long-context inference",
  "\u8D28\u91CF\u901A\u8FC7": "Quality passed",
  "\u8D28\u91CF\u672A\u901A\u8FC7": "Quality failed",
  "\u767B\u8BB0\u8D28\u91CF\u7ED3\u8BBA": "Record the quality verdict",
  "\u751F\u6210\u9A8C\u6536\u62A5\u544A": "Generate acceptance report",
  "SGLang \u8865\u4E01\u53EF\u4E0B\u8F7D": "SGLang patch ready to download",
  "\u6682\u65E0\u901A\u8FC7\u6821\u9A8C\u7684\u5339\u914D\u8865\u4E01": "No matching patch has passed validation yet",
  "\u6838\u5BF9\u8865\u4E01\u548C\u9002\u7528\u7684\u6E90\u7801\u7248\u672C": "Check the patch and compatible source version",
  "\u914D\u7F6E\u52A9\u624B": "Set up assistant",
  "\u7EE7\u7EED\u81EA\u52A8\u63A8\u8FDB\u524D\uFF0C\u8BF7\u5148\u6D4B\u8BD5\u5E76\u4FDD\u5B58 AGH \u6A21\u578B\u3002": "Test and save the AGH model before resuming automation.",
  "\u7EE7\u7EED\u8FD0\u884C": "Resume",
  "\u6309\u672C\u6B21\u590D\u7528\u7B56\u7565\u7EE7\u7EED\uFF0C\u4E0D\u6388\u6743\u81EA\u4E3B\u5F00\u53D1\u3002": "Resume with the current reuse policy. This does not authorize autonomous development.",
  "\u5728\u5269\u4F59\u9884\u7B97\u5185\u91CD\u65B0\u68C0\u67E5\u540C\u4E00\u7248\u8865\u4E01\uFF0C\u6309\u539F\u6388\u6743\u81EA\u52A8\u5BA1\u6279\u540E\u518D\u5B9E\u6D4B\uFF0C\u4E0D\u91CD\u590D\u8BA1\u6B21\u3002": "Recheck the same patch within the remaining budget, then approve it automatically under the original authorization before testing. This does not count as another submission.",
  "\u5728\u5269\u4F59\u9884\u7B97\u5185\u91CD\u65B0\u68C0\u67E5\u540C\u4E00\u7248\u8865\u4E01\uFF0C\u91CD\u65B0\u5BA1\u6279\u540E\u518D\u5B9E\u6D4B\uFF0C\u4E0D\u91CD\u590D\u8BA1\u6B21\u3002": "Recheck the same patch within the remaining budget. Testing requires renewed approval. This does not count as another submission.",
  "\u672A\u5B8C\u6210\u7684\u8349\u7A3F\u4E0D\u8BA1\u6B21\u3002\u6CBF\u7528\u539F\u6388\u6743\u548C\u5269\u4F59\u9884\u7B97\u7EE7\u7EED\u5F00\u53D1\u3002": "Unfinished drafts do not count as submissions. Resume development with the original permissions and remaining budget.",
  "\u6CBF\u7528\u521B\u5EFA\u65F6\u7684\u6388\u6743\u548C\u5269\u4F59\u9884\u7B97\uFF0C\u6838\u5BF9\u5DF2\u4FDD\u5B58\u7684\u7ED3\u679C\u540E\u7EE7\u7EED\u3002": "Check saved results, then resume with the original permissions and remaining budget.",
  "\u6682\u505C\u6392\u961F": "Pause queue",
  "\u5192\u70DF\u7ED3\u679C\u5DF2\u4FDD\u5B58\u3002\u7B49 9B \u5B8C\u6210 S7 \u540E\uFF0C27B \u4F1A\u81EA\u52A8\u7EE7\u7EED\u3002": "Smoke test results saved. 27B will resume automatically when 9B finishes S7.",
  "\u65AD\u70B9\u7EED\u8DD1": "Resume from checkpoint",
  "\u6062\u590D\u6392\u961F\uFF0C\u4FDD\u7559\u5192\u70DF\u7ED3\u679C\u30029B \u5B8C\u6210 S7 \u540E\u624D\u4F1A\u7EE7\u7EED\u3002": "Rejoin the queue and keep the smoke test results. Work will resume only after 9B finishes S7.",
  "\u786E\u8BA4\u6682\u505C": "Confirm pause",
  "\u6B63\u5728\u91CA\u653E\u8D44\u6E90\uFF0C\u5982\u957F\u65F6\u95F4\u672A\u7ED3\u675F\u53EF\u91CD\u65B0\u68C0\u67E5\u3002": "Releasing resources. Check again if this takes too long.",
  "\u63A5\u7EED\u5F00\u53D1": "Resume development",
  "\u4FDD\u7559\u5DF2\u6709\u6D4B\u91CF\u7ED3\u679C\uFF0C\u4ECE S3 \u7EE7\u7EED\u7814\u7A76\u5E76\u5F00\u53D1\u65B0\u8865\u4E01\u3002": "Keep existing measurements and resume research and patch development at S3.",
  "\u6682\u505C": "Pause",
  "\u786E\u8BA4\u6682\u505C\u540E\u505C\u6B62\u8BA1\u65F6\u3002\u4FDD\u7559\u5DF2\u5B8C\u6210\u7684\u7ED3\u679C\uFF0C\u672A\u5B8C\u6210\u7684\u8F6E\u6B21\u5C06\u91CD\u8DD1\uFF0C\u7528\u65F6\u7D2F\u8BA1\u3002": "The timer stops once the pause is confirmed. Completed results are kept. Unfinished rounds restart, and time already spent still counts.",
  "\u6838\u5BF9\u5DF2\u4FDD\u5B58\u7684\u7ED3\u679C\uFF0C\u63A5\u7740\u81EA\u52A8\u5F80\u4E0B\u8DD1\u3002": "Check saved results and continue automatically.",
  "\u786E\u8BA4\u5E76\u542F\u52A8 S0": "Confirm and start S0",
  "\u6CBF\u7528\u51BB\u7ED3\u914D\u7F6E\u3001\u53C2\u8003\u8D1F\u8F7D\u548C GSM8K 1,319 \u9898\u534F\u8BAE\uFF0C\u56DE\u653E 41 \u6761\u5192\u70DF\u8BF7\u6C42\u3002": "Replay 41 smoke test requests using the frozen settings, reference workload, and 1,319-question GSM8K protocol.",
  "\u6CBF\u7528\u51BB\u7ED3\u914D\u7F6E\uFF0C\u542F\u52A8 S1": "Start S1 with frozen settings",
  "\u5728\u540C\u4E00\u914D\u7F6E\u4E0B\u8DD1 4 \u8F6E\u6027\u80FD A/A \u548C 2 \u8F6E GSM8K \u8D28\u91CF\u57FA\u7EBF\u3002": "Run four A/A performance rounds and two GSM8K quality baseline rounds with the same settings.",
  "\u6CBF\u7528\u51BB\u7ED3\u914D\u7F6E\uFF0C\u542F\u52A8 S2": "Start S2 with frozen settings",
  "\u56DE\u653E P1 \u51BB\u7ED3\u6D41\u91CF\uFF0C\u91C7\u96C6 GPU \u8FFD\u8E2A\u548C\u6279\u6B21\u65E5\u5FD7\uFF0C\u7EDF\u8BA1\u7B97\u5B50\u8017\u65F6\u3002": "Replay frozen P1 traffic, collect GPU traces and batch logs, and summarize operator timings.",
  "\u6309 S2 \u5B9E\u6D4B\u6570\u636E\u6574\u7406\u70ED\u70B9\u548C\u5916\u90E8\u53C2\u8003\uFF0C\u4F9B\u5019\u9009\u590D\u6838\u3002": "Compile hotspots and external references from S2 measurements for candidate review.",
  "\u786E\u8BA4\u5E76\u767B\u8BB0 S3": "Confirm and record S3",
  "\u63D0\u4EA4\u5DF2\u590D\u6838\u7684\u5019\u9009\u7ED3\u8BBA\uFF0C\u7531 PAA \u68C0\u67E5\u7B5B\u9009\u8BC1\u636E\u3002": "Submit the reviewed candidate decisions so PAA can verify the screening evidence.",
  "\u9A8C\u8BC1 {0}": "Validate {0}",
  "\u4F7F\u7528\u51BB\u7ED3\u914D\u7F6E\u68C0\u67E5\u7CBE\u5EA6\u3001\u5F00\u5173\u5173\u95ED\u540E\u7684\u590D\u73B0\u7ED3\u679C\u548C\u670D\u52A1\u5192\u70DF\u3002": "Use the frozen settings to verify accuracy, check reproducibility with the feature disabled, and smoke-test the service.",
  "\u6838\u5BF9\u5DF2\u4FDD\u5B58\u7684\u7ED3\u679C\u540E\u7EE7\u7EED S5\u3002": "Check saved results before resuming S5.",
  "\u5F53\u524D\u8FD9\u6B21\u6D4B\u91CF\u5B8C\u6210\u5E76\u4FDD\u5B58\u540E\u6682\u505C\uFF0C\u91CA\u653E GPU\u3002": "Pause and release the GPUs after the current measurement finishes and is saved.",
  "\u542F\u52A8 S5 \u6027\u80FD\u5BF9\u7167": "Start S5 performance comparison",
  "\u6CBF\u7528\u51BB\u7ED3\u6D41\u91CF\u548C\u5168\u90E8\u9A8C\u6536\u95E8\u69DB\u3002\u901A\u8FC7\u540E\u91C7\u96C6\u4E24\u4EFD\u673A\u5236\u8FFD\u8E2A\u3002": "Use the frozen traffic and all acceptance thresholds. Collect two mechanism traces if the comparison passes.",
  "\u6838\u5BF9\u5E76\u767B\u8BB0 S5": "Review and record S5",
  "\u6838\u5BF9\u4E24\u4EFD\u8FFD\u8E2A\u53CA\u76EE\u6807\u7B97\u5B50\u7684\u5DE5\u4F5C\u8DEF\u5F84\u540E\uFF0C\u586B\u5199\u590D\u6838\u7ED3\u8BBA\u3002": "Review both traces and the target operator\u2019s execution path, then enter your findings.",
  "\u8BF7\u586B\u5199\u4F60\u5728\u4E24\u4EFD\u8FFD\u8E2A\u4E2D\u6838\u5BF9\u7684\u76EE\u6807\u7B97\u5B50\u3001\u8017\u65F6\u53D8\u5316\u548C\u7ED3\u8BBA\u3002": "Enter the target operator you checked in both traces, the change in execution time, and your conclusion.",
  "\u8BF7\u586B\u5199\u81F3\u5C11 10 \u4E2A\u5B57\u7B26\u7684\u673A\u5236\u6838\u5BF9\u7ED3\u8BBA\u3002": "Enter at least 10 characters for the mechanism review.",
  "\u6309\u51BB\u7ED3\u534F\u8BAE\u8FD0\u884C\u5C01\u5B58\u9898\u548C\u957F\u4E0A\u4E0B\u6587\u63A2\u9488\u3002\u63A2\u9488\u7ED3\u679C\u4EC5\u4F5C\u89C2\u5BDF\u3002": "Run the held-out questions and long-context probes under the frozen protocol. Probe results are for observation only.",
  "\u751F\u6210 S7 \u9A8C\u6536\u62A5\u544A": "Generate S7 acceptance report",
  "\u6309\u5DF2\u767B\u8BB0\u7684\u9A8C\u6536\u8BC1\u636E\u751F\u6210\u62A5\u544A\uFF0C\u5E76\u66F4\u65B0\u8865\u4E01\u4EA4\u4ED8\u72B6\u6001\u3002": "Generate the report from recorded acceptance evidence and update patch delivery status.",
  "\u6062\u590D\u68C0\u67E5\u672A\u901A\u8FC7\uFF0C\u8BF7\u6838\u5BF9\u4E2D\u65AD\u73B0\u573A\u3002": "Resume checks failed. Review the state at interruption.",
  "\u5DF2\u8BF7\u6C42\u6682\u505C\uFF0C\u7B49\u5F85\u5F53\u524D\u6D4B\u91CF\u4FDD\u5B58\u3002": "Pause requested. Waiting for the current measurement to be saved.",
  "\u4EFB\u52A1\u5DF2\u6682\u505C\u3002": "Task paused.",
  "\u5DF2\u63D0\u4EA4\u7EED\u8DD1\u8BF7\u6C42\u3002": "Resume requested.",
  "S5 \u5DF2\u767B\u8BB0\u3002": "S5 recorded.",
  "PAA \u5DF2\u6536\u5230\u9636\u6BB5\u542F\u52A8\u8BF7\u6C42\u3002": "PAA received the request to start the stage.",
  "\u57FA\u7EBF\u6D4B\u91CF\u5B8C\u6210\u540E\u4F1A\u663E\u793A\u62A5\u544A\u3002": "The report will appear when baseline measurements finish.",
  "\u6B63\u5728\u8BFB\u53D6\u57FA\u7EBF\u62A5\u544A\u3002": "Loading baseline report.",
  "\u5DF2\u9A8C\u6536": "Accepted",
  "\u5F85\u9A8C\u6536": "Awaiting review",
  "\u542F\u52A8\u95F4\u6CE2\u52A8": "Run-to-run variation",
  "\u8BF7\u6C42\u9519\u8BEF": "Request errors",
  "GSM8K \u6B63\u786E\u9898\u6570": "Correct GSM8K answers",
  "\u6307\u6807": "Metric",
  "P1 \u53C2\u8003\u8D1F\u8F7D": "P1 reference workload",
  "P2 \u538B\u6D4B": "P2 stress test",
  "\u7AEF\u5230\u7AEF\u5E73\u5747\u8017\u65F6": "Mean end-to-end latency",
  "\u9996 token P50": "Time to first token (P50)",
  "\u9996 token P95": "Time to first token (P95)",
  "\u6BCF\u8F93\u51FA token \u8017\u65F6": "Time per output token",
  "{0} \u79D2 \u2192 {1} \u79D2": "{0} s \u2192 {1} s",
  "{0} \u79D2 \u2192 \u2014": "{0} s \u2192 \u2014",
  "{0} \u79D2": "{0} s",
  "\u57FA\u7EBF\u9A8C\u6536": "Baseline review",
  "\u9A8C\u6536\u51B3\u5B9A": "Review decision",
  "\u63A5\u53D7\u57FA\u7EBF": "Accept baseline",
  "\u505C\u6B62\u672C\u8F6E": "Stop this run",
  "\u91CD\u65B0\u914D\u7F6E": "Reconfigure",
  "\u9A8C\u6536\u53E3\u5F84\u6216\u7406\u7531": "Acceptance criteria or rationale",
  "\u4F8B\u5982\uFF1A\u63A5\u53D7 P1 \u4F5C\u4E3A\u5BF9\u7167\uFF0CP2 \u53EA\u505A\u538B\u6D4B\u3002": "Example: Accept P1 as the control. Use P2 only for stress testing.",
  "\u63D0\u4EA4\u51B3\u5B9A": "Submit decision",
  "S1 \u6D4B\u91CF\u5B8C\u6210\u540E\uFF0C\u53EF\u4EE5\u63D0\u4EA4\u57FA\u7EBF\u9A8C\u6536\u51B3\u5B9A\u3002": "You can submit your baseline decision when S1 measurements finish.",
  "\u6B64\u5B9E\u9A8C\u7531 API \u4EFB\u52A1\u7BA1\u7406\u3002\u8BF7\u5728\u300CAPI \u4EFB\u52A1\u300D\u4E2D\u67E5\u770B\u5E76\u63D0\u4EA4\u5BA1\u6279\u51B3\u5B9A\u3002": "An API task manages this experiment. Review and submit your decision in API tasks.",
  "\u5DF2\u8BB0\u5F55\u51B3\u5B9A\uFF1A{0}\u3002": "Decision recorded: {t0}.",
  "\u6838\u5BF9\u6027\u80FD\u548C\u8D28\u91CF\u7ED3\u679C\u540E\u63D0\u4EA4\u51B3\u5B9A\u3002": "Review performance and quality results, then submit your decision.",
  "\u62A5\u544A\u7F3A\u5C11\u57FA\u7EBF\u6458\u8981\uFF0C\u8BF7\u5237\u65B0\u4EFB\u52A1\u540E\u518D\u6838\u5BF9\u3002": "The report is missing the baseline digest. Refresh the task and review it again.",
  "\u6D4B\u91CF\u5DF2\u5B8C\u6210\uFF0C\u6B63\u5728\u8BFB\u53D6\u9A8C\u6536\u6240\u9700\u62A5\u544A\u3002": "Measurements complete. Loading the report for review.",
  "\u8BF7\u9009\u62E9\u51B3\u5B9A\u5E76\u586B\u5199\u9A8C\u6536\u53E3\u5F84\u3002": "Select a decision and enter your acceptance criteria.",
  "\u4EFB\u52A1 {0} \u7684\u9A8C\u6536\u51B3\u5B9A\u5DF2\u63D0\u4EA4\u3002": "Review decision submitted for task {0}.",
  "\u9A8C\u6536\u51B3\u5B9A\u5DF2\u63D0\u4EA4\u3002": "Review decision submitted.",
  "\u4EFB\u52A1 {0}\uFF1A{1}": "Task {0}: {t1}",
  "\u5176\u4ED6\u5B9E\u6D4B": "Other measurements",
  "\u67E5\u770B S7 \u9A8C\u6536\u62A5\u544A": "View S7 acceptance report",
  "\u4E0B\u8F7D SGLang \u8865\u4E01": "Download SGLang patch",
  "\u4E0B\u8F7D\u8FD0\u884C\u65F6\u8865\u4E01": "Download runtime patch",
  "S0 \u5192\u70DF\u8BF7\u6C42": "S0 smoke test requests",
  "{0} \u6761": "{0}",
  "S2 GPU \u65F6\u95F4\u5F52\u56E0\u8986\u76D6\u7387": "S2 GPU time attribution coverage",
  "S3 \u7B5B\u67E5\u8303\u56F4": "S3 screening scope",
  "{0} \u4E2A\u70ED\u70B9": "Hotspots: {0}",
  "S3 \u5916\u90E8\u53C2\u8003": "S3 external references",
  "S3 \u70ED\u70B9\u5360\u6BD4": "S3 hotspot share",
  "S5 P1 \u6BCF\u8F93\u51FA token \u8017\u65F6\u53D8\u5316": "S5 P1 change in time per output token",
  "\u4E3B\u9A8C\u6536": "Primary criterion",
  "\u975E\u52A3\u9A8C\u6536": "Non-inferiority criterion",
  "\u4EC5\u62A5\u544A": "Report only",
  "\u4EC5\u538B\u6D4B": "Stress test only",
  "\u53E3\u5F84\u5F85\u6838\u5BF9": "Criteria pending review",
  "S5 P2 \u5E73\u5747\u7AEF\u5230\u7AEF\u8017\u65F6": "S5 P2 mean end-to-end latency",
  "S5 \u673A\u5236\u8FFD\u8E2A": "S5 mechanism traces",
  "{0} \u2192 {1} \u6B21 kernel \u8C03\u7528": "{0} \u2192 {1} kernel calls",
  "S6 \u6B63\u786E\u7387\u53D8\u5316": "S6 change in accuracy",
  "{0} \u4E2A\u767E\u5206\u70B9": "{0} pp",
  "\u672C\u8F6E\u4E0D\u4EA4\u4ED8": "No delivery for this run",
  "\u4EA4\u4ED8\u8303\u56F4": "Delivery scope",
  "\u8FD0\u884C\u65F6\u8865\u4E01\uFF0C\u5C1A\u672A\u5B8C\u6210\u72EC\u7ACB\u6E90\u7801\u590D\u6D4B": "Runtime patch; independent source retest pending",
  "\u8865\u4E01\u9002\u7528\u7684 SGLang \u63D0\u4EA4": "Compatible SGLang commit",
  "\u4E0A\u6B21\u540C\u6B65 {0}": "Last synced {t0}",
  "\u6B63\u5728\u540C\u6B65": "Syncing",
  "\u62A5\u544A\u91CD\u8BD5\u4E2D": "Retrying report",
  "\u5386\u53F2\u5FEB\u7167": "Historical snapshot",
  "\u5B9E\u65F6\u540C\u6B65": "Live sync",
  "\u91CD\u65B0\u8FDE\u63A5\u4E2D": "Reconnecting",
  "\u8BFB\u53D6\u8D85\u65F6": "Read timed out",
  "\u5B9E\u9A8C\u8FDB\u5EA6\u4E0E\u5F53\u524D\u9009\u62E9\u4E0D\u7B26\u3002": "Progress does not match the selected experiment.",
  "\u62A5\u544A\u4E0E\u5B9E\u9A8C\u4E0D\u7B26\u3002": "The report does not match the experiment.",
  "\u62A5\u544A\u8BFB\u53D6\u5931\u8D25\uFF0C\u6B63\u5728\u91CD\u8BD5\u3002": "Could not load the report. Retrying.",
  "\u6682\u65F6\u65E0\u6CD5\u540C\u6B65\uFF0C\u6B63\u5728\u91CD\u8BD5\u3002": "Sync unavailable. Retrying.",
  "\u4EFB\u52A1\u5217\u8868\u8BFB\u53D6\u5931\u8D25\uFF0C\u6B63\u5728\u91CD\u8BD5\u3002": "Could not load the task list. Retrying.",
  "\u62A5\u544A\u5DF2\u7ECF\u53D8\u5316\uFF0C\u8BF7\u5237\u65B0\u5E76\u91CD\u65B0\u6838\u5BF9\u518D\u63D0\u4EA4\u3002": "The report changed. Refresh and review it again before submitting.",
  "\u6027\u80FD\u548C\u8D28\u91CF\u6D4B\u91CF\u90FD\u5B8C\u6210\u540E\u624D\u53EF\u9A8C\u6536\u3002": "Review requires both performance and quality measurements to finish.",
  "S1 \u6D4B\u91CF\u4ECD\u5728\u8FDB\u884C\u3002": "S1 measurements are still running.",
  "\u5DF2\u6709 S1 \u6D4B\u91CF\u8BB0\u5F55\uFF0C\u8BF7\u5148\u6838\u5BF9\u670D\u52A1\u5668\u4E0A\u7684\u4EFB\u52A1\u3002": "S1 measurements already exist. Check the task on the server first.",
  "\u8FD9\u4EFD\u57FA\u7EBF\u672A\u901A\u8FC7\u6D4B\u91CF\u95E8\u69DB\u3002": "This baseline did not meet the measurement thresholds.",
  "\u8FD9\u6761\u4EFB\u52A1\u5DF2\u6709\u4E00\u4EFD\u9A8C\u6536\u51B3\u5B9A\u3002": "This task already has a review decision.",
  "\u8BF7\u5148\u5B8C\u6210 S0\u3002": "Complete S0 first.",
  "\u8BF7\u5148\u9A8C\u6536\u5E76\u767B\u8BB0 S1 \u57FA\u7EBF\u3002": "Accept and record the S1 baseline first.",
  "\u5DF2\u6709 S2 \u4EA7\u7269\u6216\u5F85\u5904\u7406\u7684\u542F\u52A8\u786E\u8BA4\uFF0C\u8BF7\u5148\u6838\u5BF9\u3002": "S2 artifacts or a pending start confirmation already exist. Review them first.",
  "S2 \u7684\u51BB\u7ED3\u914D\u7F6E\u6216\u5DE5\u4F5C\u8D1F\u8F7D\u5DF2\u53D8\u5316\u3002": "The frozen S2 settings or workload changed.",
  "S2 \u91C7\u96C6\u7A97\u53E3\u8D85\u51FA\u51BB\u7ED3\u8D1F\u8F7D\u8303\u56F4\u3002": "The S2 capture window exceeds the frozen workload range.",
  "\u8BF7\u5148\u901A\u8FC7\u5E76\u767B\u8BB0 S4\u3002": "Pass and record S4 first.",
  "\u5DF2\u6709 S5 \u5DE5\u4F5C\u8FDB\u7A0B\u6216\u8BC1\u636E\uFF0C\u8BF7\u5148\u6838\u5BF9\u3002": "An S5 worker or evidence already exists. Review it first.",
  "S5 \u673A\u5236\u8FFD\u8E2A\u6750\u6599\u672A\u9F50\u3002": "S5 mechanism traces are incomplete.",
  "\u673A\u5236\u8FFD\u8E2A\u4E0E\u751F\u6210\u6458\u8981\u65F6\u7684\u6570\u636E\u4E0D\u4E00\u81F4\u3002": "The mechanism traces no longer match the data used to generate the digest.",
  "\u5DF2\u6709\u4E00\u4EFD\u673A\u5236\u6838\u5BF9\u51B3\u5B9A\uFF0C\u8BF7\u5148\u68C0\u67E5\u3002": "A mechanism review decision already exists. Check it first.",
  "PAA \u62D2\u7EDD\u767B\u8BB0 S5\uFF0C\u8BF7\u68C0\u67E5\u9A8C\u6536\u8BC1\u636E\u3002": "PAA declined to record S5. Check the acceptance evidence.",
  "S5 \u6B63\u5728\u6267\u884C\uFF0C\u8BF7\u7B49\u5F53\u524D\u64CD\u4F5C\u7ED3\u675F\u3002": "S5 is running. Wait for the current operation to finish.",
  "S5 \u6027\u80FD\u9A8C\u6536\u901A\u8FC7\u540E\u624D\u53EF\u542F\u52A8 S6\u3002": "S5 must pass the performance review before S6 can start.",
  "\u5DF2\u6709 S6 \u5DE5\u4F5C\u8FDB\u7A0B\u6216\u8BC1\u636E\uFF0C\u8BF7\u5148\u6838\u5BF9\u3002": "An S6 worker or evidence already exists. Review it first.",
  "\u5F53\u524D\u6CA1\u6709\u53EF\u751F\u6210\u62A5\u544A\u7684\u5019\u9009\u3002": "No candidate is available for a report.",
  "\u8BF7\u5148\u5B8C\u6210\u6027\u80FD\u548C\u8D28\u91CF\u5224\u5B9A\u3002": "Complete the performance and quality reviews first.",
  "\u5DF2\u6709\u4E0D\u540C\u7684 S7 \u62A5\u544A\uFF0C\u8BF7\u5148\u6838\u5BF9\u3002": "A different S7 report already exists. Review it first.",
  "PAA \u62D2\u7EDD\u767B\u8BB0 S7\uFF0C\u8BF7\u68C0\u67E5\u62A5\u544A\u8BC1\u636E\u3002": "PAA declined to record S7. Check the report evidence.",
  "\u5F53\u524D\u4EFB\u52A1\u6B63\u5728\u6267\u884C\uFF0C\u8BF7\u7A0D\u540E\u751F\u6210\u62A5\u544A\u3002": "The task is running. Generate the report later.",
  "\u8BF7\u5148\u5B8C\u6210 S2 \u6027\u80FD\u91C7\u96C6\u548C\u767B\u8BB0\u3002": "Collect and record S2 performance data first.",
  "S2 \u4EA7\u7269\u6216\u51BB\u7ED3\u914D\u7F6E\u4E0E\u767B\u8BB0\u65F6\u4E0D\u4E00\u81F4\u3002": "S2 artifacts or frozen settings have changed since registration.",
  "S2 \u8986\u76D6\u7387\u672A\u901A\u8FC7\uFF0C\u4E0D\u80FD\u5F00\u59CB\u7B5B\u9009\u3002": "S2 coverage fell below the threshold. Screening cannot start.",
  "\u5DF2\u6709 S3 \u7B5B\u9009\u6587\u4EF6\uFF0C\u8BF7\u6838\u5BF9\u3002": "S3 screening files already exist. Review them first.",
  "\u4EFB\u52A1\u6B63\u5728\u5904\u7406\u5176\u4ED6\u9636\u6BB5\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5\u3002": "Another stage is running. Try again later.",
  "\u8BF7\u5148\u8865\u9F50\u5019\u9009\u7ED3\u8BBA\u548C\u7B5B\u9009\u4F9D\u636E\u3002": "Complete the candidate decisions and screening rationale first.",
  "S3 \u7B5B\u9009\u8BC1\u636E\u672A\u901A\u8FC7 PAA \u6821\u9A8C\uFF0C\u8BF7\u91CD\u65B0\u6838\u5BF9\u3002": "The S3 screening evidence failed PAA validation. Review it again.",
  "\u8BF7\u5148\u5B8C\u6210 S3 \u7B5B\u9009\u548C\u767B\u8BB0\u3002": "Complete and record S3 screening first.",
  "\u5F53\u524D\u51BB\u7ED3\u914D\u7F6E\u6216 S3 \u7ED3\u8BBA\u672A\u652F\u6301\u8BE5\u5019\u9009\u3002": "The frozen settings or S3 findings do not support this candidate.",
  "\u5DF2\u6709 S4 \u4EFB\u52A1\u6216\u4EA7\u7269\uFF0C\u8BF7\u5148\u6838\u5BF9\u3002": "An S4 task or artifact already exists. Review it first."
};

// src/locales/workbench.js
var workbench_default = {
  "\u63A8\u7406\u4F18\u5316\u5DE5\u4F5C\u53F0": "Inference optimization workbench",
  "\u63A8\u7406\u4F18\u5316\u63A7\u5236\u53F0": "Inference optimization",
  "\u5DE5\u4F5C\u53F0\u5BFC\u822A": "Workbench navigation",
  "\u670D\u52A1\u5668\u73AF\u5883": "Server setup",
  "GPU \u4E0E\u6A21\u578B": "GPUs & models",
  "\u516C\u5F00\u7ECF\u9A8C": "Public knowledge",
  "\u81EA\u52A8\u8C03\u4F18": "Auto tuning",
  "\u81EA\u52A8\u8C03\u4F18\uFF08L1/L2\uFF09": "Auto tuning (L1/L2)",
  "\u6DF1\u5EA6\u4F18\u5316": "Deep optimization",
  "\u6DF1\u5EA6\u4F18\u5316\uFF08L3\uFF09": "Deep optimization (L3)",
  "API \u4EFB\u52A1": "API tasks",
  "\u624B\u52A8\u914D\u7F6E": "Manual setup",
  "\u8BFB\u53D6\u914D\u7F6E\u4E2D": "Loading settings",
  "\u6B63\u5728\u4E3A AGH \u4E3B\u673A\u4E0B\u8F7D Python \u8FD0\u884C\u65F6": "Downloading the Python runtime for the AGH host",
  "\u6B63\u5728\u4E3A AGH \u4E3B\u673A\u5B89\u88C5 Python \u8FD0\u884C\u65F6": "Installing the Python runtime on the AGH host",
  "\u5DF2\u8FDE\u63A5\uFF08\u4E0A\u6B21\u68C0\u6D4B\u901A\u8FC7\uFF09": "Connected (last check passed)",
  "\u5F85\u521D\u59CB\u5316": "Setup required",
  "\u5F85\u68C0\u6D4B": "Not checked",
  "\u5DF2\u65AD\u5F00": "Disconnected",
  "\u8FDE\u63A5\u5F02\u5E38": "Connection error",
  "\u672C\u673A\u73AF\u5883": "Local environment",
  "\u672A\u914D\u7F6E SSH": "SSH not configured",
  "SSH \u6309\u9700\u8FDE\u63A5\uFF0C\u72B6\u6001\u8868\u793A\u6700\u8FD1\u4E00\u6B21\u68C0\u6D4B\u7ED3\u679C\uFF0C\u4E0D\u4EE3\u8868\u6301\u7EED\u5728\u7EBF\u3002": "SSH connects on demand. This is the last check result, not a live connection indicator.",
  "\u8BF7\u5148\u5B8C\u6210\u5F53\u524D\u64CD\u4F5C\u7684\u5BA1\u6279\u3002": "Resolve the pending approval before starting another action.",
  "\u6D4B\u8BD5\u56DE\u6267\u65E0\u6548\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6\u914D\u7F6E\u3002": "Invalid test response. Reload the settings.",
  "\u5DF2\u6279\u51C6\uFF0C\u6B63\u5728\u6D4B\u8BD5 AGH \u6A21\u578B\u2026": "Approved. Testing the AGH model\u2026",
  "\u5DF2\u6279\u51C6\uFF0C\u6B63\u5728\u51C6\u5907 OpenCode \u5E76\u6D4B\u8BD5 DeepSeek \u8FDE\u63A5\u3002\u9996\u6B21\u4E0B\u8F7D\u7EA6 64\u201380 MB\uFF0C\u8BF7\u7A0D\u5019\u3002": "Approved. Setting up OpenCode and testing DeepSeek. The initial download is about 64\u201380 MB.",
  "\u914D\u7F6E\u5DF2\u5207\u6362\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6\u3002": "Settings have changed. Reload them to continue.",
  "\u8BF7\u6C42\u5931\u8D25\uFF08HTTP {0}\uFF09\u3002": "Request failed (HTTP {0}).",
  "\u6B63\u5728\u8BFB\u53D6\u670D\u52A1\u5668\u914D\u7F6E\u2026": "Loading server settings\u2026",
  "\u914D\u7F6E\u8BFB\u53D6\u5931\u8D25": "Could not load settings",
  "\u65E0\u6CD5\u5237\u65B0\u670D\u52A1\u5668\u914D\u7F6E\uFF1A{0} \u8BF7\u91CD\u8BD5\u3002": "Could not refresh server settings: {t0} Try again.",
  "\u65E0\u6CD5\u540C\u6B65\u670D\u52A1\u5668\u914D\u7F6E\uFF1A{0}": "Could not sync server settings: {t0}",
  "\u65E0\u6CD5\u8BFB\u53D6\u670D\u52A1\u5668\u914D\u7F6E\uFF1A{0}": "Could not read server settings: {t0}",
  "\u65E0\u6CD5\u8BFB\u53D6 PAA \u670D\u52A1\u56DE\u6267\u3002": "Could not read the PAA service response.",
  "\u8BF7\u5728 AGH\u300C\u5F85\u5904\u7406 \u2192 \u63D2\u4EF6\u8BF7\u6C42\u300D\u4E2D\u6838\u5BF9\u672C\u6B21\u64CD\u4F5C\uFF0C\u9009\u62E9\u300C\u5141\u8BB8\u4E00\u6B21\u300D\u6216\u300C\u62D2\u7EDD\u300D\u3002": "Review this action in AGH under Needs attention \u2192 Plugin requests. Choose Allow once or Reject.",
  "\u6B63\u5728\u7B49\u5F85 PAA \u64CD\u4F5C\u56DE\u6267\u2026": "Waiting for PAA to respond\u2026",
  "\u672C\u6B21\u64CD\u4F5C\u672A\u83B7\u5F97\u6709\u6548\u6279\u51C6\u3002": "This action does not have a valid approval.",
  "\u672C\u6B21\u64CD\u4F5C\u5DF2\u88AB\u62D2\u7EDD\u6216\u53D6\u6D88\u3002": "Action denied or canceled.",
  "\u6267\u884C\u7ED3\u679C\u5C1A\u4E0D\u660E\u786E\uFF0C\u8BF7\u5148\u5237\u65B0\u4EFB\u52A1\u5217\u8868\u6838\u5BF9\u3002": "The outcome is unknown. Refresh the task list before trying again.",
  "S7 \u9A8C\u6536\u62A5\u544A": "S7 validation report",
  "\u4E0B\u8F7D\u62A5\u544A": "Download report",
  "\u5173\u95ED\u62A5\u544A": "Close report",
  "\u91CD\u8BD5 {0}": "Retry {0}",
  "\u65E7\u7248\u5F15\u64CE\u672A\u901A\u8FC7\u9A8C\u8BC1\u3002": "The previous engine failed verification.",
  "\u63A8\u8FDB\u5668\u5F02\u5E38\u505C\u6B62": "The experiment runner stopped unexpectedly",
  "\u68C0\u67E5\u8BB0\u5F55": "Check records",
  "\u8BF7\u5148\u6838\u5BF9\u63D0\u4EA4\u7ED3\u679C {0}": "Check submission {0} first",
  "\u5B58\u5728\u6B63\u5728\u8FD0\u884C\u7684\u8C03\u4F18\u4EFB\u52A1\uFF0C\u8BF7\u5148\u7ED3\u675F\u4EFB\u52A1\u3002": "A tuning task is running. Stop it first.",
  "SSH \u8BA4\u8BC1\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u79C1\u94A5\u3002": "SSH authentication failed. Check your private key.",
  "SSH \u8FDE\u63A5\u8D85\u65F6": "SSH connection timed out",
  "SSH \u8FDE\u63A5\u4E2D\u65AD\uFF0C\u65E0\u6CD5\u786E\u8BA4\u8FDC\u7AEF\u72B6\u6001\u3002": "SSH connection lost. Remote status is unknown.",
  "\u8FD0\u884C\u5668": "Runner",
  "\u5DF2\u6821\u9A8C": "Verified",
  "\u663E\u5B58\u4E0D\u8DB3": "Insufficient GPU memory",
  "\u6A21\u578B\u62D2\u7EDD\u4E86\u6D4B\u8BD5\u8BF7\u6C42": "The model rejected the test request",
  "\u6A21\u578B\u8BBF\u95EE\u672A\u6388\u6743": "Model access not authorized",
  "\u6B63\u5728\u7F16\u5199\u7B2C {0} \u7248\u8865\u4E01": "Writing patch version {0}",
  "\u672A\u8BFB\u5230\u65B0\u8D44\u6599\uFF0C\u4E5F\u672A\u751F\u6210\u65B0\u8349\u7A3F\u3002": "No new material was read and no new draft was produced.",
  "\u5DF2\u6062\u590D": "Resumed",
  "\u68C0\u67E5\u7ED3\u6784": "Checking structure",
  "\u8BF7\u5BA1\u6279": "Approval required",
  "\u6B63\u5728\u5B9E\u6D4B": "Testing",
  "GPU \u5F00\u53D1\u5B9E\u6D4B\u8D85\u8FC7 30 \u5206\u949F\uFF0C\u5DF2\u505C\u6B62\u3002": "GPU development test stopped after exceeding 30 minutes.",
  "\u8BF7\u91CD\u65B0\u5BA1\u6279": "New approval required",
  "\u672A\u6536\u5230\u56DE\u6267": "No response received",
  "\u6839\u636E\u4E0A\u7248\u53CD\u9988\u4FEE\u590D": "Applying feedback from the previous version",
  "\u5386\u53F2\u7F16\u5199\u8BB0\u5F55": "Draft history",
  "\u5B9E\u6D4B\u672A\u901A\u8FC7": "Test failed",
  "\u8FDE\u7EED 10 \u5206\u949F\u65E0\u8FDB\u5C55\uFF0C\u5DF2\u4FDD\u7559\u8349\u7A3F\u3002": "No progress for 10 minutes. Draft saved.",
  "\u6B63\u5728\u7F16\u5199\u65B0\u8865\u4E01": "Writing a new patch",
  "\u8BF7\u6838\u5BF9\u8349\u7A3F": "Review the draft",
  "\u6838\u5BF9\u5019\u9009\u7ED3\u6784": "Checking candidate structure",
  "\u7F3A\u5C11\u65B9\u6848": "Missing plan",
  "\u81EA\u52A8\u5BA1\u6279\u901A\u8FC7\uFF0C\u6B63\u5728 GPU \u4E0A\u9A8C\u8BC1\u8BE5\u8865\u4E01\u3002": "Automatically approved. Validating the patch on the GPU.",
  "\u5DF2\u5F00\u59CB\u5B9E\u6D4B": "Test started"
};

// src/locales/sync.js
var sync_default = {
  "AGH \u672C\u5730": "Local AGH",
  "SSH \u5DE5\u4F5C\u533A": "SSH workspace",
  "\u79BB\u7EBF": "Offline",
  "\u7B49\u5F85\u56DE\u6267": "Awaiting receipt",
  "\u526F\u672C\u5DF2\u6821\u9A8C": "Copy verified",
  "\u5171 {0} \u4EFD": "Total: {0}",
  "\u90E8\u7F72\u5230\u5DE5\u4F5C\u533A": "Deploy to workspace",
  "\u5185\u5BB9\u76F8\u540C\u7684\u526F\u672C\u53EF\u590D\u7528\uFF0C\u4E0D\u4F1A\u8986\u76D6\u5176\u4ED6\u7248\u672C\u3002": "Identical copies can be reused. Other versions are never overwritten.",
  "\u7ECF AGH \u5BA1\u6279\u540E\uFF0C\u901A\u8FC7 SSH \u540C\u6B65\u5230\u6307\u5B9A\u5DE5\u4F5C\u533A\u3002": "After approval in AGH, the dataset syncs over SSH to the specified workspace.",
  "\u53EF\u79BB\u7EBF\u7BA1\u7406\u672C\u5730\u6570\u636E\u96C6\u3002": "You can manage local datasets offline.",
  "L3 \u59CB\u7EC8\u4F7F\u7528\u6807\u51C6 GSM8K\u3002": "L3 always uses standard GSM8K.",
  "\u4E1A\u52A1\u8BF7\u6C42\u4EC5\u7528\u4E8E\u541E\u5410\u6D4B\u91CF\uFF0C\u4E0D\u8BC4\u4F30\u7B54\u6848\u8D28\u91CF\u3002": "Production requests measure throughput only, not answer quality.",
  "\u6B63\u5728\u7B49\u5F85\u90E8\u7F72\u5BA1\u6279\u4E0E\u6821\u9A8C\u56DE\u6267\u2026": "Waiting for deployment approval and verification\u2026",
  "\u5173\u95ED\u4E0A\u4F20\u9762\u677F": "Close upload panel"
};

// src/locales/dial.js
var dial_default = {
  "\u7B49\u5F85\u5BA1\u6279\u7684\u65F6\u95F4\u8BA1\u5165\u4EFB\u52A1\u9884\u7B97\u3002": "Time spent waiting for approval counts toward the task budget.",
  "\u4EFB\u52A1\u9636\u6BB5": "Task stages",
  "\u5386\u53F2\u4EFB\u52A1": "Archived tasks",
  "\u590D\u6838\u4EFB\u52A1": "Review task",
  "\u53D6\u6D88\u4EFB\u52A1\uFF1F": "Cancel task?",
  "\u53D6\u6D88\u540E\u5C06\u505C\u6B62\u4EFB\u52A1\u7684\u540E\u7EED\u6B65\u9AA4\u3002": "No further steps will run after cancellation.",
  "\u786E\u8BA4\u53D6\u6D88\u4EFB\u52A1": "Confirm cancellation"
};

// src/locales/wiring.js
var wiring_default = {
  "\u4EC5\u7528\u4E8E\u5DF2\u6709\u5B9E\u9A8C\u73AF\u5883\u3002\u52A9\u624B\u8D26\u6237\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883\u300D\u4E2D\u5355\u72EC\u7BA1\u7406\u3002": "For existing experiment environments only. Manage assistant accounts separately in Server setup.",
  "\u542F\u52A8\u73AF\u5883": "Startup environment",
  "\u7EE7\u627F": "Inherited",
  "\u5B9E\u9A8C\u73AF\u5883": "Environment",
  "\u5F85\u6D4B\u8BD5": "Not tested",
  "\u68C0\u67E5\u4E2D": "Checking",
  "\u53EF\u9009\u9879\u672A\u901A\u8FC7": "Optional check failed",
  "\u6D4B\u8BD5\u548C\u68C0\u67E5\u53EA\u9488\u5BF9\u8349\u7A3F\uFF0C\u4FDD\u5B58\u540E\u624D\u5207\u6362\u73AF\u5883\u3002": "Tests and checks use your draft. The environment switches only when you save.",
  "\u8FD4\u56DE\u8FDE\u63A5\u65B9\u5F0F": "Back to connection method",
  "\u8FDC\u7A0B\u5B9E\u9A8C\u73AF\u5883": "Remote environment",
  "\u79C1\u94A5\u53EA\u586B\u5199 AGH \u4E3B\u673A\u4E0A\u7684\u8DEF\u5F84\u3002\u5B9E\u9A8C\u9A71\u52A8\u3001\u7AD9\u70B9\u914D\u7F6E\u3001S0 \u548C\u4EFB\u52A1\u6839\u76EE\u5F55\u4F7F\u7528\u670D\u52A1\u5668\u7EDD\u5BF9\u8DEF\u5F84\u3002": "Enter only the private key path on the AGH host. Use absolute server paths for the driver, site configuration, S0 and task root.",
  "\u68C0\u67E5\u672A\u901A\u8FC7\u3002\u4FDD\u5B58\u914D\u7F6E\u4E0D\u4F1A\u89E3\u51B3\u68C0\u67E5\u4E2D\u53D1\u73B0\u7684\u95EE\u9898\u3002": "A check failed. Saving settings will not resolve the reported issues.",
  "\u4F7F\u7528\u8FDC\u7A0B Linux \u670D\u52A1\u5668\u4E0A\u4EE5 / \u5F00\u5934\u7684\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4E0D\u652F\u6301 ~ \u6216\u73AF\u5883\u53D8\u91CF\u3002": "Use absolute paths starting with / on the remote Linux server. Do not use ~ or environment variables.",
  "\u8FDC\u7A0B\u73AF\u5883\u8981\u6C42": "Remote environment requirements",
  "\u4FDD\u7559\u8349\u7A3F": "Keep draft"
};

// src/i18n.js
var english = catalog(bridge_default, environment_default, research_default, setup_default, data_default, tune_default, experiment_default, console_default3, workbench_default, sync_default, dial_default, wiring_default);
var attributes = ["aria-label", "aria-description", "aria-valuetext", "placeholder", "title", "alt", "label"];
var dates = /* @__PURE__ */ new WeakMap();
var errors = /* @__PURE__ */ new WeakMap();
function raw(text2) {
  const span = document.createElement("span");
  span.translate = false;
  span.textContent = text2;
  return span;
}
function language(element5) {
  return element5.getRootNode().host?.lang === "en" ? "en" : "zh-CN";
}
function translate(element5, source) {
  return language(element5) === "en" ? english(source) : source;
}
function validity(input, source) {
  if (source) errors.set(input, source);
  else errors.delete(input);
  input.setCustomValidity(translate(input, source));
}
function formatNumber(element5, number, options) {
  return number.toLocaleString(language(element5), options);
}
var formats = {
  clock: { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" },
  time: { timeStyle: "medium" },
  date: { dateStyle: "short" },
  datetime: { dateStyle: "short", timeStyle: "medium" }
};
var dateFormats = /* @__PURE__ */ new Map();
function dateText(date, style, locale) {
  const key = `${locale}:${style}`;
  if (!dateFormats.has(key)) dateFormats.set(key, new Intl.DateTimeFormat(locale, formats[style]));
  return dateFormats.get(key).format(date);
}
function formatDate(element5, date, style) {
  if (!Number.isFinite(date.getTime())) return "\u2014";
  const source = dateText(date, style, "zh-CN");
  dates.set(element5, { date, style, source });
  return source;
}
function bindLanguage(root, locale, signal) {
  const host = root.getRootNode().host;
  const originals = /* @__PURE__ */ new WeakMap();
  function render(node, element5) {
    const current = node.nodeValue;
    const previous = originals.get(node);
    const source = previous?.display === current ? previous.source : current;
    if (!source.trim()) return;
    let display = source;
    if (host.lang === "en") {
      display = english(source);
      const stamp = dates.get(element5);
      if (stamp && display.includes(stamp.source)) {
        display = display.replace(stamp.source, dateText(stamp.date, stamp.style, "en"));
      }
    }
    if (display === source) originals.delete(node);
    else originals.set(node, { source, display });
    if (display !== current) node.nodeValue = display;
  }
  function visit(node) {
    if (node.nodeType === Node.TEXT_NODE) return render(node, node.parentElement);
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches('[translate="no"], style, script')) return;
    for (const name of attributes) {
      const attr = node.getAttributeNode(name);
      if (attr) render(attr, node);
    }
    if (errors.has(node)) node.setCustomValidity(translate(node, errors.get(node)));
    if (node.matches("textarea, [contenteditable]")) return;
    for (let child = node.firstChild; child; child = child.nextSibling) visit(child);
  }
  let currentLocale;
  const options = { childList: true, subtree: true, characterData: true, attributeFilter: attributes };
  const observer = new MutationObserver((records) => {
    observer.disconnect();
    for (const { type, target, attributeName, addedNodes } of records) {
      const parent = target.nodeType === Node.TEXT_NODE ? target.parentElement : target;
      if (!root.contains(parent) || parent.closest('[translate="no"], textarea, [contenteditable], style, script')) continue;
      if (type === "childList") {
        for (const child of addedNodes) if (child.parentNode === target) visit(child);
      } else if (type === "characterData") render(target, parent);
      else {
        const attr = target.getAttributeNode(attributeName);
        if (attr) render(attr, target);
      }
    }
    observer.observe(root, options);
  });
  function sync() {
    const next = locale.getSnapshot();
    if (currentLocale === next) return;
    currentLocale = next;
    observer.disconnect();
    host.lang = next;
    host.setAttribute("aria-label", translate(root, "\u63A8\u7406\u4F18\u5316\u5DE5\u4F5C\u53F0"));
    visit(root);
    if (next === "en") observer.observe(root, options);
  }
  const unsubscribe = locale.subscribe(sync);
  signal.addEventListener("abort", () => {
    unsubscribe();
    observer.disconnect();
  }, { once: true });
  sync();
}

// src/transport.js
var service = "paa.console.execute";
async function read(services, path, revision) {
  const result = await services.query("paa.console.read", revision ? { path, revision } : { path });
  if (!Number.isInteger(result?.status)) throw Error("\u65E0\u6CD5\u8BFB\u53D6 PAA \u670D\u52A1\u56DE\u6267\u3002");
  return result;
}
async function execute(services, input, signal, inform) {
  const operationId = crypto.randomUUID();
  const dispatch = () => services.effect(service, input, { operationId });
  let receipt = await dispatch();
  let approved = false;
  let displayed;
  while (receipt?.state === "running" || receipt?.state === "approval-required") {
    signal.throwIfAborted();
    const waiting = receipt.state === "approval-required";
    if (displayed !== receipt.state) {
      inform(waiting ? "\u8BF7\u5728 AGH\u300C\u5F85\u5904\u7406 \u2192 \u63D2\u4EF6\u8BF7\u6C42\u300D\u4E2D\u6838\u5BF9\u672C\u6B21\u64CD\u4F5C\uFF0C\u9009\u62E9\u300C\u5141\u8BB8\u4E00\u6B21\u300D\u6216\u300C\u62D2\u7EDD\u300D\u3002" : "\u6B63\u5728\u7B49\u5F85 PAA \u64CD\u4F5C\u56DE\u6267\u2026");
      displayed = receipt.state;
    }
    await new Promise((resolve) => setTimeout(resolve, waiting ? 1e3 : 350));
    signal.throwIfAborted();
    receipt = await services.readOperation(service, operationId, { includeApprovalStatus: true });
    signal.throwIfAborted();
    if (receipt.state !== "approval-required" || receipt.approvalStatus === "pending") continue;
    if (receipt.approvalStatus !== "allowed" || approved) throw Error("\u672C\u6B21\u64CD\u4F5C\u672A\u83B7\u5F97\u6709\u6548\u6279\u51C6\u3002");
    approved = true;
    receipt = await dispatch();
  }
  if (receipt?.state === "completed" && Number.isInteger(receipt.output?.status)) return receipt.output;
  if (receipt?.state === "refused" || receipt?.state === "cancelled") throw Error("\u672C\u6B21\u64CD\u4F5C\u5DF2\u88AB\u62D2\u7EDD\u6216\u53D6\u6D88\u3002");
  throw Error("\u6267\u884C\u7ED3\u679C\u5C1A\u4E0D\u660E\u786E\uFF0C\u8BF7\u5148\u5237\u65B0\u4EFB\u52A1\u5217\u8868\u6838\u5BF9\u3002");
}
function download(filename2, blob) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename2;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1e3);
}
function savePatch({ filename: filename2, base64 }) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  download(filename2, new Blob([bytes], { type: "application/octet-stream" }));
}
function showReport(root, markdown, id) {
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-label", "S7 \u9A8C\u6536\u62A5\u544A");
  dialog.className = "report-dialog";
  const actions = document.createElement("div");
  actions.className = "report-actions";
  const save = document.createElement("button");
  save.className = "primary";
  save.textContent = "\u4E0B\u8F7D\u62A5\u544A";
  save.onclick = () => download(`${id}-S7.md`, new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
  const close = document.createElement("button");
  close.className = "secondary";
  close.textContent = "\u5173\u95ED\u62A5\u544A";
  close.onclick = () => dialog.close();
  const content = document.createElement("pre");
  content.translate = false;
  content.textContent = markdown;
  actions.append(save, close);
  dialog.append(actions, content);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  root.append(dialog);
  dialog.showModal();
}

// src/model.js
function validModel(value) {
  if (typeof value !== "string" || value.length > 8190 || value.length > 4095 && [...value].length > 4095) return false;
  if (!value.startsWith("/")) return /^(?:Qwen\/)?[A-Za-z0-9][A-Za-z0-9_.+-]{0,159}$/.test(value);
  const parts = value.slice(1).split("/");
  if (parts.at(-1) === "") parts.pop();
  return parts.length > 0 && /^[\p{L}\p{N}_][\p{L}\p{N}_ .@+-]*$/u.test(parts.pop()) && parts.every((part) => /^\.*[\p{L}\p{N}_@+-][\p{L}\p{N}_ .@+-]*$/u.test(part));
}
function preflightPath(model, count) {
  const path = `/v1/paa/runs/preflight?model=${encodeURIComponent(model)}`;
  return count == null ? path : `${path}&gpu_num=${count}`;
}

// src/canvas-ui.js
var paths = {
  adjust: "M3 7h3m5 0h10M3 17h10m5 0h3 M6 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0 -5 0 M13 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0 -5 0",
  layers: "m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
  cube: "m3 7 9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5",
  data: "M4 6a8 3.5 0 1 0 16 0 8 3.5 0 1 0-16 0v12c0 4.5 16 4.5 16 0V6M4 12c0 4.5 16 4.5 16 0",
  gpu: "M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
  flask: "M9 3h6m-5 0v6L4 19q-1 2 2 2h12q3 0 2-2L14 9V3M7 14h10",
  right: "m9 5 7 7-7 7",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  down: "m6 9 6 6 6-6",
  close: "M6 6l12 12M18 6 6 18",
  refresh: "M20 4v6h-6M4 20v-6h6M4.5 9a8 8 0 0 1 15-1M4.5 16a8 8 0 0 0 15-1",
  pause: "M6 4h4v16H6zM14 4h4v16h-4z",
  history: "M3 4v5h5m-5 0a9 9 0 1 1 0 6M12 7v5l3 2",
  play: "M6 3v18l14-9Z",
  stop: "M5 5h14v14H5z",
  chart: "M3 3v18h18M8 16V9m5 7V4m5 12v-5",
  plus: "M4 12h16M12 4v16",
  check: "m4 12 5 5L20 6",
  file: "M5 3h9l5 5v13H5zM14 3v5h5M9 12h6m-6 4h4",
  download: "M12 2v13m-5-5 5 5 5-5M4 16v5h16v-5",
  code: "m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16",
  pulse: "M2 12h5l3-9 4 18 3-9h5",
  minus: "M4 12h16",
  fit: "M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6",
  pointer: "m4 3 16 10-8 1-4 7Z",
  hand: "M6 12V6a1.5 1.5 0 1 1 3 0v5-7a1.5 1.5 0 1 1 3 0v7-6a1.5 1.5 0 1 1 3 0v7-4a1.5 1.5 0 1 1 3 0v7c0 9-10 8-12 4l-4-7q-.5-3 2-2l2 2Z",
  target: "M12 1v4m0 14v4M1 12h4m14 0h4M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0"
};
function icon(key, size2 = 17) {
  return `<svg aria-hidden="true" width="${size2}" height="${size2}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`;
}
function el(parent, tag, text2, cls) {
  const node = document.createElement(tag);
  if (text2 != null) node.textContent = text2;
  if (cls) node.className = cls;
  parent.append(node);
  return node;
}
function action(root, label2, onClick, cls = "btn", glyph) {
  const b = el(root, "button", label2, cls);
  if (glyph) b.insertAdjacentHTML("afterbegin", icon(glyph));
  b.type = "button";
  b.onclick = onClick;
  return b;
}

// src/studio-detail.js
function detailDrawer(panel, title) {
  const dialog = el(panel, "dialog", null, "studio-detail");
  dialog.setAttribute("aria-label", title);
  const header = el(dialog, "header", null, "studio-detail-head");
  el(header, "h2", title);
  const close = () => dialog.close();
  action(header, "\u5173\u95ED\u8BE6\u60C5", close, "text-button", "close");
  const body = el(dialog, "div");
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog && event.clientX < dialog.getBoundingClientRect().left) close();
  });
  return {
    close,
    show(...nodes) {
      body.replaceChildren(...nodes);
      dialog.showModal();
      dialog.scrollTop = 0;
    }
  };
}

// src/resource-board.html
var resource_board_default = '<button type="button" class="resource-board" aria-controls="gpu-details">\n  <svg aria-hidden="true" viewBox="0 0 560 188" fill="none">\n    <path d="M30 89 190 7 482 96 322 177Z" fill="currentColor" opacity=".3"/>\n    <path d="M40 80v16l282 86 160-81V86L322 166Z" fill="#0d1932" stroke="#52729c"/>\n    <path d="M42 92l280 85 159-81" stroke="currentColor" stroke-width="2"/>\n    <path d="M40 80 200 0 482 86 322 166Z" fill="#42658b" stroke="#98b8d7" stroke-width="1.5"/>\n    <g transform="matrix(1 .305 -1 .50 200 0)">\n      <rect x="7" y="7" width="268" height="146" rx="9" fill="#10203a" stroke="#a3c3db"/>\n      <path d="M18 25h41l13 14h120l14-14h55M18 42h41l13 14h120l14-14h55M18 60h47l13 10h120l14-10h49M18 80h245M18 100h47l13-10h120l14 10h49M18 118h41l13-14h120l14 14h55M18 135h41l13-14h120l14 14h55" stroke="currentColor" opacity=".65" stroke-width="2"/>\n      <path d="M45 18v125M236 18v125" stroke="currentColor" stroke-width="39" stroke-dasharray="19 7" opacity=".38"/>\n      <path d="M45 20v125M236 20v125" stroke="#091526" stroke-width="36" stroke-dasharray="15 11"/>\n      <rect x="80" y="18" width="122" height="124" rx="8" stroke="#7293b6" stroke-width="3" fill="#163454"/>\n      <rect x="89" y="27" width="104" height="106" rx="4" stroke="currentColor" stroke-width="2"/>\n      <path d="M95 40h93M95 88h93M95 120h93" stroke="currentColor" opacity=".52" stroke-width="13" stroke-dasharray="13 3"/>\n      <path d="M95 56h93M95 72h93M95 104h93" stroke="currentColor" opacity=".73" stroke-width="13" stroke-dasharray="13 3"/>\n      <path class="gpu-scan" d="M94 33h94" stroke="white" stroke-width="3"/>\n      <path d="M16 16h.1M16 144h.1M266 16h.1M266 144h.1" stroke="#aac2dd" stroke-width="7" stroke-linecap="round"/>\n    </g>\n    <path d="M90 103l116 36" stroke="#070d18" stroke-width="9"/>\n    <path d="M92 104l114 35" stroke="#8ca7c8" stroke-width="6" stroke-dasharray="3 5"/>\n    <path d="M261 156l32 10" stroke="currentColor" stroke-width="4"/>\n    <path d="M410 116h77l22-22h51" stroke="currentColor" stroke-width="1.5"/>\n    <circle cx="410" cy="116" r="4" fill="currentColor"/>\n  </svg>\n  <span><b></b><small></small></span>\n</button>\n';

// src/resources.js
function supportsRunModel(model) {
  return model.id === "Qwen/Qwen3.5-9B" && model.quant === "BF16" || model.id === "Qwen/Qwen3.8-27B-NVFP4-RadixArk";
}
function modelPicker(select, path, accepts = (item) => validModel(item?.id)) {
  const manual = ":path";
  function value() {
    return select.value === manual ? path.value : select.value;
  }
  function validate() {
    const custom = select.value === manual;
    path.disabled = path.parentElement.hidden = !custom;
    if (custom && !path.value.startsWith("/") || !validModel(value())) {
      return "\u8BF7\u586B\u5199\u4EE5 / \u5F00\u5934\u7684\u670D\u52A1\u5668\u6A21\u578B\u76EE\u5F55\uFF0C\u4E0D\u5141\u8BB8 . \u6216 .. \u8DEF\u5F84\u6BB5\u3002";
    }
  }
  async function load(request, current, preferred) {
    const previous = select.value;
    select.disabled = path.disabled = path.parentElement.hidden = true;
    select.replaceChildren(new Option("\u6B63\u5728\u8BFB\u53D6\u6A21\u578B\u2026", ""));
    const catalog3 = /* @__PURE__ */ new Map();
    let label2 = "\u624B\u52A8\u586B\u5199\u670D\u52A1\u5668\u6A21\u578B\u76EE\u5F55";
    try {
      const { models: models2 } = await request("/v1/models");
      if (!current()) return;
      for (const item of models2) {
        if (item && accepts(item)) catalog3.set(item.id, item);
      }
    } catch {
      if (!current()) return;
      label2 = "\u9884\u7F6E\u5217\u8868\u4E0D\u53EF\u7528\uFF0C\u624B\u52A8\u586B\u5199\u670D\u52A1\u5668\u6A21\u578B\u76EE\u5F55";
    }
    if (preferred && !catalog3.has(preferred)) {
      path.value = "";
      label2 = "\u6A21\u578B\u76EE\u5F55\u5DF2\u53D8\u5316\uFF0C\u624B\u52A8\u586B\u5199\u670D\u52A1\u5668\u6A21\u578B\u76EE\u5F55";
    }
    const models = [...catalog3.values()];
    select.replaceChildren(...models.map((item) => {
      const option = new Option([item.display_name || item.id, item.quant].filter(Boolean).join(" \xB7 "), item.id);
      option.translate = false;
      return option;
    }), new Option(label2, manual));
    select.value = preferred ? catalog3.has(preferred) ? preferred : manual : previous === manual || catalog3.has(previous) ? previous : models.find((item) => !item.reason)?.id || models[0]?.id || manual;
    select.disabled = false;
  }
  return { load, validate, value };
}
function directoryDetails(model, info) {
  return model.startsWith("/") && info.quant && info.shards ? `\u76EE\u5F55\u68C0\u67E5\u901A\u8FC7\uFF0C\u6A21\u578B\u7CBE\u5EA6 ${info.quant}\uFF0C\u5171 ${info.shards} \u4E2A\u6743\u91CD\u6587\u4EF6\u3002` : "";
}
function element(tag, className, text2, original = false) {
  const node = document.createElement(tag);
  if (original) node.translate = false;
  if (className) node.className = className;
  if (text2 != null) node.textContent = text2;
  return node;
}
function facts(entries) {
  const list = element("dl", "resource-facts");
  for (const [label2, value, localized] of entries) {
    const item = element("div");
    item.append(element("dt", "", label2), element("dd", "", value ?? "\u2014", !localized));
    list.append(item);
  }
  return list;
}
function usage(label2, value, max, description) {
  const row = element("div", "resource-usage");
  row.append(element("span", "", label2), element("strong", "", description));
  if (Number.isFinite(value) && max > 0 && value >= 0 && value <= max) {
    const meter = element("progress");
    meter.setAttribute("aria-label", label2);
    meter.max = max;
    meter.value = value;
    row.append(meter);
  }
  return row;
}
function availability(gpu) {
  if (gpu.available) return ["ready", "\u53EF\u5206\u914D"];
  if (gpu.busy) return ["busy", "\u5360\u7528\u4E2D"];
  if (gpu.reserved) return ["reserved", "\u4FDD\u7559\u5361"];
  return ["blocked", "\u4E0D\u53EF\u5206\u914D"];
}
function gpuCard(gpu) {
  const card = element("article", "resource-item resource-gpu");
  const heading = element("div", "resource-heading");
  const [, state2] = availability(gpu);
  heading.append(
    element("span", "resource-index", `GPU ${gpu.index}`),
    element("h3", "", gpu.name, true),
    element("span", gpu.available ? "resource-state" : "resource-state resource-warning", state2)
  );
  const { memory_total_mib: total, memory_used_mib: used, memory_free_mib: free, utilization_pct: util } = gpu;
  card.append(heading);
  if (gpu.uuid) card.append(element("p", "resource-id", gpu.uuid, true));
  const metrics = element("div", "resource-metrics");
  metrics.append(
    usage("GPU \u5229\u7528\u7387", util, 100, util == null ? "\u672A\u77E5" : `${util}%`),
    usage("\u5DF2\u7528 / \u603B\u663E\u5B58", used, total, `${used ?? "\u672A\u77E5"} / ${total ?? "\u672A\u77E5"} MiB`)
  );
  card.append(metrics);
  if (gpu.sm || gpu.compute_capability || gpu.compute_processes != null || free != null) {
    card.append(facts([
      ["\u67B6\u6784", gpu.sm],
      ["\u8BA1\u7B97\u80FD\u529B", gpu.compute_capability],
      ["\u8BA1\u7B97\u8FDB\u7A0B", gpu.compute_processes],
      ["\u5269\u4F59\u663E\u5B58", free == null ? null : `${free} MiB`]
    ]));
  }
  const reasons = [];
  if (gpu.locked) reasons.push("GPU \u6216\u7AEF\u53E3\u5DF2\u9501\u5B9A");
  if (gpu.pending) reasons.push("\u4EFB\u52A1\u542F\u52A8\u9884\u7559");
  if (gpu.reserved) reasons.push("\u670D\u52A1\u5668\u4FDD\u7559\u5361");
  if (!gpu.supported) {
    if (!gpu.sm) reasons.push("\u65E0\u6CD5\u8BC6\u522B GPU \u67B6\u6784");
    if (!total || free == null || free < 0 || free > total) reasons.push("\u663E\u5B58\u4FE1\u606F\u7F3A\u5931\u6216\u5F02\u5E38");
  }
  if (reasons.length) card.append(element("p", "resource-warning", reasons.join(" \xB7 ")));
  return card;
}
function inventory(data, board, info, selection) {
  if (!Array.isArray(data?.gpus)) throw new Error("\u670D\u52A1\u5668\u672A\u8FD4\u56DE GPU \u6E05\u5355\u3002");
  const content = element("div", "resource-inventory");
  const counts = element("div", "resource-counts");
  for (const [label2, count, detail] of [
    ["\u53EF\u89C1 GPU", data.total_gpus, "\u5F53\u524D\u73AF\u5883\u53EF\u89C1\u7684\u6574\u5361"],
    ["\u7A7A\u95F2 GPU", data.free_gpus, "\u65E0\u8BA1\u7B97\u8FDB\u7A0B\u3001\u4EFB\u52A1\u9501\u6216\u542F\u52A8\u9884\u7559"],
    ["\u53EF\u5206\u914D GPU", data.available_gpus, "\u7A7A\u95F2\u4E14\u672A\u4FDD\u7559\uFF0C\u67B6\u6784\u4E0E\u663E\u5B58\u4FE1\u606F\u6709\u6548"]
  ]) {
    const item = element("div");
    const labelNode = element("span", "", label2);
    labelNode.title = detail;
    item.append(labelNode, element("strong", "", count ?? "\u672A\u77E5"));
    counts.append(item);
  }
  content.append(counts);
  if (!data.gpus.length) {
    el(content, "p", "\u672A\u53D1\u73B0\u53EF\u89C1 GPU\uFF0C\u8BF7\u68C0\u67E5\u5B9E\u9A8C\u670D\u52A1\u5668\u7684\u8BBE\u5907\u5206\u914D\u548C CUDA \u53EF\u89C1\u8303\u56F4\u3002", "muted");
    return content;
  }
  const stack = el(content, "div", null, "resource-stack");
  const pager = el(content, "div", null, "resource-pager");
  const pageSize2 = 4;
  const prev = action(pager, "\u4E0A\u4E00\u9875", () => draw(start - pageSize2), "secondary");
  const range = el(pager, "span", null, "muted");
  const next = action(pager, "\u4E0B\u4E00\u9875", () => draw(start + pageSize2), "secondary");
  pager.hidden = data.gpus.length <= pageSize2;
  let start;
  function inspect(gpu, selected) {
    selection.id = gpu.uuid ?? gpu.index;
    for (const button of stack.children) button.setAttribute("aria-pressed", String(button === selected));
    info.replaceChildren(gpuCard(gpu));
    info.parentElement.scrollTop = 0;
  }
  function draw(index) {
    start = index - index % pageSize2;
    const end = Math.min(data.gpus.length, start + pageSize2);
    prev.disabled = start === 0;
    next.disabled = end === data.gpus.length;
    range.textContent = `${start + 1}\u2013${end} / ${data.gpus.length}`;
    stack.replaceChildren();
    for (let i = start; i < end; i++) {
      const gpu = data.gpus[i];
      const button = board.cloneNode(true);
      const [tone, state2] = availability(gpu);
      button.dataset.tone = tone;
      button.querySelector("b").textContent = `GPU ${gpu.index}`;
      button.querySelector("small").textContent = state2;
      button.onclick = () => inspect(gpu, button);
      stack.append(button);
    }
    inspect(data.gpus[index], stack.children[index - start]);
  }
  const previous = data.gpus.findIndex((gpu) => (gpu.uuid ?? gpu.index) === selection.id);
  draw(Math.max(0, previous));
  el(content, "p", "\u9009\u62E9\u677F\u5361\u67E5\u770B\u6700\u8FD1\u4E00\u6B21\u8BFB\u53D6\u7684\u5229\u7528\u7387\u548C\u663E\u5B58\u3002", "muted");
  const drivers = el(content, "details");
  el(drivers, "summary", "\u9A71\u52A8\u4E0E\u73AF\u5883");
  if (data.driver_version || data.cuda_driver_max || data.torch_version || data.torch_cuda) {
    drivers.append(facts([
      ["NVIDIA \u9A71\u52A8", data.driver_version],
      ["\u9A71\u52A8\u6700\u9AD8\u652F\u6301 CUDA", data.cuda_driver_max],
      ["PyTorch", data.torch_version],
      ["PyTorch \u7F16\u8BD1\u7528 CUDA", data.torch_cuda]
    ]));
  }
  el(drivers, "p", "\u591A\u5361\u4EFB\u52A1\u9700\u4F7F\u7528\u76F8\u540C\u578B\u53F7\u3001\u67B6\u6784\u548C\u663E\u5B58\u5BB9\u91CF\u7684 GPU\uFF0C\u5B9E\u9645\u5F20\u6570\u4EE5\u6A21\u578B\u9884\u68C0\u4E3A\u51C6\u3002", "muted");
  return content;
}
function catalog2(data, newRun, drawer) {
  if (!Array.isArray(data?.models)) throw new Error("\u670D\u52A1\u5668\u672A\u8FD4\u56DE\u6A21\u578B\u76EE\u5F55\u3002");
  if (!data.models.length) return element("p", "muted", "\u672A\u627E\u5230\u9884\u7F6E\u6A21\u578B\uFF0C\u53EF\u5728\u65B0\u5EFA\u4EFB\u52A1\u65F6\u624B\u52A8\u586B\u5199\u670D\u52A1\u5668\u6A21\u578B\u76EE\u5F55\u3002");
  const content = element("div", "resource-models");
  for (const model of data.models) {
    const card = el(content, "article", null, "resource-item resource-model");
    const open = action(card, "", () => {
      const detail = element("div", "resource-detail");
      detail.append(element("h3", "", model.display_name || model.id, true));
      if (model.display_name && model.display_name !== model.id) detail.append(element("code", "", model.id, true));
      detail.append(facts([
        ["\u67B6\u6784", model.architecture],
        ["\u7CBE\u5EA6 / \u91CF\u5316", model.quant],
        ["\u53C2\u6570\u91CF", model.params_b == null ? null : `${model.params_b}B`],
        ["\u9884\u8BA1 GPU", model.estimated_gpus == null ? "\u5F85\u9884\u68C0" : `${model.estimated_gpus} \u5F20`, true]
      ]));
      if (model.reason) el(detail, "p", `\u4E0D\u7B26\u5408\u5B9E\u9A8C\u8981\u6C42\uFF1A${model.reason}`, "resource-warning");
      if (supportsRunModel(model)) {
        action(detail, model.reason ? "\u91CD\u65B0\u9884\u68C0" : "\u65B0\u5EFA\u4EFB\u52A1", () => {
          drawer.close();
          newRun(model.id);
        }, "primary", "plus");
      } else el(detail, "span", "\u4EC5\u5C55\u793A", "muted");
      drawer.show(detail);
    }, "resource-open", "flask");
    open.append(element("strong", "", model.display_name || model.id, true));
    if (model.quant) open.append(element("small", "", model.quant, true));
    open.insertAdjacentHTML("beforeend", icon("right"));
  }
  el(content, "p", `\u5171 ${data.models.length} \u4E2A\u6A21\u578B\u3002\u6253\u5F00\u8BE6\u60C5\u540E\u53EF\u53D1\u8D77\u9884\u68C0\uFF0C\u4E0D\u4F1A\u81EA\u52A8\u63D0\u4EA4\u3002\u4EC5\u5C55\u793A\u7684\u6A21\u578B\u53EF\u5728\u65B0\u5EFA\u4EFB\u52A1\u65F6\u624B\u52A8\u586B\u5199\u76EE\u5F55\u5E76\u9884\u68C0\u3002`, "muted");
  return content;
}
function mountResources(panel, { request, signal, settings, openServer, openRun, newRun }) {
  const header = element("div", "page-head");
  const needsL3 = settings().host && !settings().configured;
  const title = el(header, "div");
  el(title, "h1", "GPU \u4E0E\u6A21\u578B");
  const tools = el(header, "div", null, "resource-heading");
  action(tools, needsL3 ? "\u67E5\u770B\u6DF1\u5EA6\u4F18\u5316\u72B6\u6001" : "\u670D\u52A1\u5668\u8BBE\u7F6E", needsL3 ? () => openRun() : openServer, "secondary", "adjust");
  const setup = element("p", "panel-card muted", needsL3 ? "SSH \u670D\u52A1\u5668\u5DF2\u914D\u7F6E\u3002\u542F\u7528 L3 \u540E\u53EF\u5728\u8FD9\u91CC\u9009\u62E9\u6DF1\u5EA6\u4F18\u5316\u7684 GPU \u548C\u6A21\u578B\u3002" : "\u8BF7\u5148\u5728\u670D\u52A1\u5668\u8BBE\u7F6E\u4E2D\u914D\u7F6E\u5B9E\u9A8C\u73AF\u5883\uFF0C\u518D\u67E5\u770B GPU \u548C\u6A21\u578B\u76EE\u5F55\u3002");
  const sections = element("div", "studio-split");
  const scene = el(sections, "section", null, "studio-scene");
  const pane = el(sections, "aside", null, "studio-pane");
  const info = el(pane, "div");
  info.id = "gpu-details";
  info.setAttribute("aria-live", "polite");
  const modelHead = el(pane, "div", null, "resource-heading");
  el(modelHead, "h2", "\u6A21\u578B\u76EE\u5F55");
  const models = el(pane, "div");
  panel.replaceChildren(header, setup, sections);
  const drawer = detailDrawer(panel, "\u6A21\u578B\u8BE6\u60C5");
  const template2 = document.createElement("template");
  template2.innerHTML = resource_board_default;
  const selection = {};
  function section(heading, controls, body, label2, path, render) {
    const status = el(heading, "p", null, "muted");
    status.setAttribute("role", "status");
    const refresh = action(controls, label2, load, controls === tools ? "secondary" : "text-button", "refresh");
    let pending2;
    async function load() {
      const config = settings();
      if (!config?.configured) {
        pending2 = null;
        refresh.hidden = true;
        status.textContent = "";
        body.replaceChildren();
        return;
      }
      if (signal.aborted || pending2 && pending2.revision === config.revision) return;
      refresh.hidden = false;
      const query = pending2 = { revision: config.revision };
      const current = () => !signal.aborted && pending2 === query && settings()?.revision === query.revision;
      refresh.disabled = true;
      if (body === scene) info.replaceChildren();
      status.textContent = "\u6B63\u5728\u8BFB\u53D6\u2026";
      body.replaceChildren();
      try {
        const data = await request(path);
        if (!current()) return;
        body.replaceChildren(render(data));
        status.textContent = `\u66F4\u65B0\u4E8E ${formatDate(status, /* @__PURE__ */ new Date(), "time")}`;
      } catch (error) {
        if (!current()) return;
        status.textContent = "\u8BFB\u53D6\u5931\u8D25";
        const message = element("p", "notice", error.message);
        message.dataset.error = "true";
        body.replaceChildren(message);
      } finally {
        if (pending2 === query) {
          pending2 = null;
          refresh.disabled = false;
        }
      }
    }
    return load;
  }
  const loadGpus = section(
    title,
    tools,
    scene,
    "\u5237\u65B0GPU \u6E05\u5355",
    "/v1/gpus",
    (data) => inventory(data, template2.content.firstElementChild, info, selection)
  );
  const loadModels = section(
    modelHead,
    modelHead,
    models,
    "\u5237\u65B0\u6A21\u578B\u76EE\u5F55",
    "/v1/models",
    (data) => catalog2(data, newRun, drawer)
  );
  return () => {
    setup.hidden = Boolean(settings()?.configured);
    sections.hidden = !setup.hidden;
    void loadGpus();
    void loadModels();
  };
}

// src/l3-state.js
var steps = {
  check: "\u590D\u6838\u73AF\u5883\u4E0E\u663E\u5361",
  build: "\u751F\u6210\u7AD9\u70B9\u548C\u8BC4\u6D4B\u8F93\u5165",
  freeze: "\u51BB\u7ED3\u8BC4\u6D4B\u534F\u8BAE",
  launch: "\u542F\u52A8 SGLang \u670D\u52A1",
  smoke: "\u6267\u884C 41 \u8BF7\u6C42\u5192\u70DF",
  verify: "\u6821\u9A8C S0 \u8BB0\u5F55"
};
function describeS0(job, config) {
  const { status, step, id, seal, reference, requests: requests2, zeroErrors, outputLengthsOk } = job;
  if (status === "queued" || status === "running") {
    return { phase: "running", title: `S0 \xB7 ${status === "queued" ? "\u6392\u961F\u4E2D" : steps[step] || "\u6267\u884C\u4E2D"}` };
  }
  if (status !== "review" && status !== "sealed") {
    return { phase: "failed", title: `S0 \u5931\u8D25 \xB7 ${steps[step] || "\u8BF7\u67E5\u770B\u539F\u56E0"}` };
  }
  if (requests2 !== 41 || zeroErrors !== true || outputLengthsOk !== true || !id || !seal) {
    return { phase: "incomplete", title: "S0 \u6838\u9A8C\u4FE1\u606F\u4E0D\u5B8C\u6574\uFF0C\u65E0\u6CD5\u542F\u7528" };
  }
  if (status === "review") return { phase: "review", title: "\u5192\u70DF\u901A\u8FC7 \xB7 \u7B49\u5F85\u786E\u8BA4\u5C01\u5B58" };
  if (config.configured && reference && reference === config.reference) return { phase: "enabled", title: "S0 \u5DF2\u5C01\u5B58 \xB7 L3 \u5DF2\u542F\u7528" };
  return { phase: "sealed", title: "S0 \u5DF2\u5C01\u5B58 \xB7 \u5C1A\u672A\u542F\u7528" };
}

// src/experiment-entry.js
function mountExperimentEntry(root, { request, signal, settings, isVisible, openSetup, openWorkspace, openL3, openAgent, reloadExperiments }, create, onEntry) {
  const title = root.querySelector("#placeholder h2");
  const guide = root.querySelector("#placeholder p");
  const button = root.querySelector("#new-run");
  const config = settings();
  let timer, version = 0, running = false;
  function render(heading, description, label2, action2, badge = "\u5F85\u914D\u7F6E", tone = "warn") {
    title.textContent = heading;
    guide.textContent = description;
    button.textContent = label2;
    button.disabled = !action2;
    button.onclick = action2 || null;
    onEntry?.({ label: label2, action: action2, badge, tone, glyph: action2 === create ? "plus" : "arrow" });
  }
  function showJob(job) {
    if (job.status === "idle") {
      render("\u5DE5\u4F5C\u533A\u5DF2\u5C31\u7EEA\uFF0C\u5C1A\u672A\u542F\u7528 L3", "SSH \u670D\u52A1\u5668\u5DF2\u914D\u7F6E\u3002\u8BF7\u5728\u7B2C 4 \u6B65\u9009\u62E9\u6A21\u578B\u548C GPU\uFF0C\u5B8C\u6210 S0 \u5192\u70DF\u6D4B\u8BD5\u5E76\u5C01\u5B58\u53C2\u8003\u5B9E\u9A8C\u3002", "\u521D\u59CB\u5316 L3", openL3);
      return;
    }
    const { phase, title: title2 } = describeS0(job, config);
    running = phase === "running";
    if (running) {
      const target = [job.model, job.gpus != null && `GPU ${job.gpus}`].filter(Boolean);
      render("L3 \u73AF\u5883\u521D\u59CB\u5316\u4E2D", title2, "\u67E5\u770B\u6267\u884C\u8FDB\u5EA6", openL3, "\u521D\u59CB\u5316\u4E2D", "live");
      if (target.length) guide.append(" \xB7 ", raw(target.join(" \xB7 ")));
      if (!document.hidden) timer = setTimeout(poll, 3e3);
    } else if (phase === "review") {
      render("S0 \u5192\u70DF\u901A\u8FC7\uFF0C\u7B49\u5F85\u786E\u8BA4\u5C01\u5B58", "41 \u6761\u8BF7\u6C42\u5747\u65E0\u9519\u8BEF\uFF0C\u8F93\u51FA\u957F\u5EA6\u68C0\u67E5\u901A\u8FC7\u3002\u8BF7\u5728\u5411\u5BFC\u4E2D\u6838\u5BF9\u8BB0\u5F55\u5E76\u6388\u6743\u542F\u7528 L3\u3002", "\u786E\u8BA4\u5C01\u5B58 S0", openL3, "\u5F85\u5C01\u5B58");
    } else if (phase === "sealed") {
      render(title2, "\u53C2\u8003\u5B9E\u9A8C\u5DF2\u5C01\u5B58\uFF0C\u8BF7\u5728\u5411\u5BFC\u4E2D\u91CD\u65B0\u542F\u7528\uFF0C\u65E0\u9700\u91CD\u590D\u6267\u884C\u5192\u70DF\u6D4B\u8BD5\u3002", "\u91CD\u8BD5\u542F\u7528 L3", openL3);
    } else {
      render(title2, job.reason || "\u8BF7\u5728\u5411\u5BFC\u4E2D\u6838\u5BF9 S0 \u8BB0\u5F55\u548C\u670D\u52A1\u5668\u65E5\u5FD7\u3002", "\u67E5\u770B S0 \u8BE6\u60C5", openL3, "\u5F85\u6838\u5BF9");
    }
  }
  async function poll() {
    if (signal.aborted || !isVisible()) return;
    const token = ++version;
    const current = () => token === version && !signal.aborted && isVisible();
    running = false;
    try {
      const job = await request("/l3/status");
      if (current()) showJob(job);
    } catch (error) {
      if (!current()) return;
      render("\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6 L3 \u72B6\u6001", error.message, "\u5237\u65B0\u72B6\u6001", reloadExperiments, "\u8BFB\u53D6\u5931\u8D25");
    }
  }
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clearTimeout(timer);
    else if (running) void poll();
  }, { signal });
  return function show(archive) {
    clearTimeout(timer);
    version++;
    running = false;
    if (archive) return;
    if (config.configured && config.agent?.engine === "agh" && !config.agent.ready) {
      render("L3 \u5DF2\u542F\u7528\uFF0C\u52A9\u624B\u5C1A\u672A\u5C31\u7EEA", "\u8BF7\u7531 AGH \u6240\u6709\u8005\u6D4B\u8BD5\u5E76\u4FDD\u5B58\u6A21\u578B\u3002SSH \u4E0A\u7684 OpenCode \u4EC5\u652F\u6301\u590D\u6838\uFF0C\u4E0D\u80FD\u66FF\u4EE3 AGH \u81EA\u4E3B\u5F00\u53D1\u3002", "\u914D\u7F6E AGH \u52A9\u624B", openAgent);
    } else if (config.configured) {
      const note = config.agent?.engine === "opencode" && config.remote ? "OpenCode \u5728 SSH \u4E0A\u4EC5\u652F\u6301\u590D\u6838\u3002\u65B0\u5EFA\u5B9E\u9A8C\u9700\u8981\u6258\u7BA1 SSH \u548C AGH \u52A9\u624B\u3002" : "\u9009\u62E9\u6A21\u578B\u548C GPU\uFF0C\u6309\u51BB\u7ED3\u7684 GSM8K \u534F\u8BAE\u5EFA\u7ACB\u57FA\u7EBF\uFF0C\u518D\u6839\u636E\u5B9E\u6D4B\u70ED\u70B9\u548C\u516C\u5F00\u8D44\u6599\u7814\u7A76\u65B0\u8865\u4E01\u3002";
      render("\u6682\u65E0\u4F18\u5316\u5B9E\u9A8C", `L3 \u5DF2\u542F\u7528\u3002${note}`, "\u65B0\u5EFA\u5B9E\u9A8C", create, "\u5F85\u521B\u5EFA", "idle");
    } else if (!config.host) {
      render("\u5C1A\u672A\u914D\u7F6E SSH \u670D\u52A1\u5668", "\u8BF7\u5148\u914D\u7F6E GPU \u670D\u52A1\u5668\u7684 SSH \u8FDE\u63A5\uFF0C\u518D\u68C0\u6D4B\u8FD0\u884C\u73AF\u5883\u3002", "\u914D\u7F6E\u670D\u52A1\u5668", openSetup);
    } else if (!config.managed || !config.ready) {
      render("SSH \u5DF2\u914D\u7F6E\uFF0C\u5DE5\u4F5C\u533A\u5C1A\u672A\u5C31\u7EEA", "\u8BF7\u68C0\u6D4B\u670D\u52A1\u5668\u73AF\u5883\uFF0C\u518D\u70B9\u51FB\u300C\u521D\u59CB\u5316\u5E76\u4F7F\u7528\u300D\u3002\u65E0\u9700\u91CD\u65B0\u586B\u5199 SSH \u8FDE\u63A5\u3002", "\u521D\u59CB\u5316\u5DE5\u4F5C\u533A", openWorkspace);
    } else {
      render("\u6B63\u5728\u8BFB\u53D6 L3 \u72B6\u6001\u2026", "\u5DE5\u4F5C\u533A\u5DF2\u5C31\u7EEA\uFF0C\u6B63\u5728\u6838\u5BF9 S0 \u8BB0\u5F55\u3002", "\u8BFB\u53D6\u4E2D\u2026", null, "\u8BFB\u53D6\u4E2D", "idle");
      void poll();
    }
  };
}

// src/canvas.js
var worldWidth = 1340;
var worldHeight = 540;
var clamp = (n, low, high) => Math.min(high, Math.max(low, n));
function tool(parent, glyph, title, run) {
  const button = action(parent, "", run, "studio-tool", glyph);
  button.title = title;
  button.setAttribute("aria-label", title);
  return button;
}
function mountCanvas(root, { signal, isVisible }, title) {
  const studio = document.createElement("section");
  studio.className = "paa-studio";
  root.prepend(studio);
  const main = el(studio, "div", null, "studio-main");
  const bar = el(main, "header", null, "studio-bar");
  const head = el(bar, "div", null, "studio-heading");
  const heading = el(head, "h1", title);
  const badge = el(head, "span", null, "studio-badge");
  const caption2 = el(head, "p");
  const ops = el(bar, "div", null, "studio-ops");
  const surface = el(main, "div", null, "studio-surface");
  const scene = el(surface, "div", null, "studio-scene");
  const dock = el(main, "div", null, "studio-dock");
  const footer = el(main, "footer", null, "studio-footer");
  const veil = action(studio, "", () => close(), "studio-veil");
  veil.tabIndex = -1;
  veil.setAttribute("aria-hidden", "true");
  const sheet = el(studio, "aside", null, "studio-sheet");
  sheet.hidden = true;
  const top = el(sheet, "header", null, "studio-sheet-head");
  const label2 = el(top, "div");
  const name = el(label2, "h2");
  const summary = el(label2, "p");
  const dismiss = tool(top, "close", "\u5173\u95ED\u9762\u677F", () => close());
  dismiss.classList.add("studio-close");
  const drawer = el(sheet, "div", null, "studio-drawer");
  const shadow = root.getRootNode();
  const camera = viewport({ main, surface, scene, footer, signal });
  let previous;
  function overlay() {
    main.inert = !sheet.hidden && studio.clientWidth <= 960;
  }
  function open(title2, subtitle = "") {
    if (sheet.hidden) previous = shadow.activeElement;
    name.textContent = title2;
    sheet.setAttribute("aria-label", title2);
    summary.textContent = subtitle;
    sheet.hidden = false;
    overlay();
    sheet.scrollTop = 0;
    dismiss.focus({ preventScroll: true });
  }
  function close(restore = true) {
    if (sheet.hidden) return;
    sheet.hidden = true;
    main.inert = false;
    if (restore && previous?.isConnected) previous.focus({ preventScroll: true });
    previous = null;
  }
  root.addEventListener("studio-leave", () => {
    close(false);
    main.scrollTop = 0;
    camera.hand(false);
  }, { signal });
  root.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || root.querySelector("dialog[open]")) return;
    if (event.key === "Escape") {
      if (!sheet.hidden) close();
      else camera.hand(false);
    } else if (event.key === "0" && sheet.hidden && !event.target.closest("input,select,textarea")) camera.fit();
  }, { signal });
  const resize = new ResizeObserver(() => {
    if (!isVisible() || !studio.clientWidth) return;
    overlay();
    camera.resize();
  });
  resize.observe(surface);
  resize.observe(studio);
  const theme = new MutationObserver(camera.refresh);
  theme.observe(shadow.host, { attributes: true, attributeFilter: ["data-theme"] });
  signal.addEventListener("abort", () => {
    resize.disconnect();
    theme.disconnect();
  }, { once: true });
  function update(text2, tone, subtitle) {
    badge.textContent = text2;
    badge.dataset.tone = tone;
    caption2.title = caption2.textContent = subtitle || "";
    camera.refresh();
  }
  return { scene, dock, ops, drawer, heading, sheet, open, close, update, isOpen: () => !sheet.hidden, refresh: camera.refresh };
}
function viewport({ main, surface, scene, footer, signal }) {
  let width, height, x = 0, y = 0, scale2 = 1, drag, moving = false, frame;
  let adjusted = false;
  const hint = el(footer, "span", "\u62D6\u52A8\u753B\u5E03 \xB7 \u6EDA\u8F6E\u7F29\u653E", "studio-help");
  const tools = el(footer, "div", null, "studio-tools");
  tools.setAttribute("role", "group");
  tools.setAttribute("aria-label", "\u753B\u5E03\u5DE5\u5177");
  const pointer = tool(tools, "pointer", "\u9009\u62E9", () => hand(false));
  const pan = tool(tools, "hand", "\u5E73\u79FB", () => hand(true));
  el(tools, "i");
  tool(tools, "minus", "\u7F29\u5C0F", () => zoom(scale2 / 1.15));
  const percent = action(tools, "100%", () => zoom(1), "studio-tool studio-zoom");
  percent.title = "\u6062\u590D\u539F\u59CB\u5927\u5C0F";
  tool(tools, "plus", "\u653E\u5927", () => zoom(scale2 * 1.15));
  el(tools, "i");
  tool(tools, "fit", "\u9002\u5E94\u753B\u5E03", fit);
  const map = action(footer, "", locate, "studio-map");
  map.setAttribute("aria-label", "\u753B\u5E03\u7F29\u7565\u56FE \xB7 \u70B9\u51FB\u5B9A\u4F4D");
  const canvas = el(map, "canvas");
  canvas.width = 288;
  canvas.height = 116;
  const ctx = canvas.getContext("2d");
  function miniature() {
    frame = 0;
    if (!canvas.clientWidth || !width || !height) return;
    const box2 = scene.getBoundingClientRect(), style = getComputedStyle(main);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.scale(canvas.width / worldWidth, canvas.height / worldHeight);
    for (const node of scene.querySelectorAll("[data-map]")) {
      const rect = node.getBoundingClientRect(), color = node.dataset.map;
      const left2 = (rect.left - box2.left) / scale2, top2 = (rect.top - box2.top) / scale2;
      ctx.fillStyle = color.startsWith("var(") ? style.getPropertyValue(color.slice(4, -1)) : color;
      if (node.classList.contains("dial")) {
        ctx.beginPath();
        ctx.ellipse(left2 + 300, top2 + 255, 231, 190, 0, 0, Math.PI * 2);
        ctx.ellipse(left2 + 300, top2 + 255, 160, 130, 0, 0, Math.PI * 2);
        ctx.fill("evenodd");
      } else ctx.fillRect(left2 + 10, top2 + 12, rect.width / scale2 - 20, rect.height / scale2 - 24);
    }
    ctx.restore();
    const left = Math.max(0, -x / scale2 / worldWidth) * canvas.width;
    const top = Math.max(0, -y / scale2 / worldHeight) * canvas.height;
    const w = Math.min(1, (width - x) / scale2 / worldWidth) * canvas.width - left;
    const h = Math.min(1, (height - y) / scale2 / worldHeight) * canvas.height - top;
    ctx.fillStyle = "#699cff22";
    ctx.strokeStyle = style.getPropertyValue("--blue");
    ctx.lineWidth = 2;
    ctx.fillRect(left, top, w, h);
    ctx.strokeRect(left + 1, top + 1, w - 2, h - 2);
  }
  function refresh() {
    if (!frame && !signal.aborted) frame = requestAnimationFrame(miniature);
  }
  signal.addEventListener("abort", () => cancelAnimationFrame(frame), { once: true });
  function draw() {
    x = clamp(x, -worldWidth * scale2 * 0.8, width - worldWidth * scale2 * 0.2);
    y = clamp(y, -worldHeight * scale2 * 0.8, height - worldHeight * scale2 * 0.2);
    scene.style.transform = `translate(${x}px,${y}px) scale(${scale2})`;
    main.style.setProperty("--origin", `${x}px ${y}px`);
    percent.textContent = `${Math.round(scale2 * 100)}%`;
    refresh();
  }
  function resize() {
    if (width === surface.clientWidth && height === surface.clientHeight && footer.clientWidth) {
      refresh();
      return;
    }
    if (adjusted && width === surface.clientWidth && footer.clientWidth && surface.clientHeight) {
      y += (surface.clientHeight - height) / 2;
      height = surface.clientHeight;
      draw();
      return;
    }
    fit();
  }
  function fit() {
    adjusted = false;
    if (!footer.clientWidth) {
      width = 0;
      scene.style.removeProperty("transform");
      hand(false);
      return;
    }
    width = surface.clientWidth;
    height = surface.clientHeight;
    if (!width || !height) return;
    scale2 = Math.min(width / (worldWidth + 50), height / worldHeight, 1.45);
    x = (width - worldWidth * scale2) / 2;
    y = (height - worldHeight * scale2) / 2;
    draw();
  }
  function zoom(value, cx = width / 2, cy = height / 2) {
    adjusted = true;
    const next = clamp(value, 0.25, 2.6);
    x = cx + (x - cx) * next / scale2;
    y = cy + (y - cy) * next / scale2;
    scale2 = next;
    draw();
  }
  function locate(event) {
    adjusted = true;
    const r = canvas.getBoundingClientRect();
    x = width / 2 - worldWidth * scale2 * (event.detail ? (event.clientX - r.left) / r.width : 0.5);
    y = height / 2 - worldHeight * scale2 * (event.detail ? (event.clientY - r.top) / r.height : 0.5);
    draw();
  }
  function hand(on) {
    moving = on;
    surface.classList.toggle("hand", on);
    pan.setAttribute("aria-pressed", String(on));
    pointer.setAttribute("aria-pressed", String(!on));
    hint.textContent = on ? "\u62D6\u52A8\u5E73\u79FB \xB7 Esc \u8FD4\u56DE\u9009\u62E9" : "\u62D6\u52A8\u753B\u5E03 \xB7 \u6EDA\u8F6E\u7F29\u653E";
  }
  hand(false);
  surface.addEventListener("wheel", (event) => {
    if (!width || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const rect = surface.getBoundingClientRect();
    zoom(scale2 * Math.exp(-clamp(event.deltaY, -120, 120) * 15e-4), event.clientX - rect.left, event.clientY - rect.top);
  }, { passive: false, signal });
  surface.onpointerdown = (event) => {
    if (!width || !event.isPrimary || event.button !== 0 || !moving && event.target.closest("button,a,input,select,[data-sector]")) return;
    drag = { id: event.pointerId, dx: event.clientX - x, dy: event.clientY - y };
    surface.setPointerCapture(event.pointerId);
    surface.classList.add("moving");
  };
  surface.onpointermove = (event) => {
    if (drag?.id !== event.pointerId) return;
    adjusted = true;
    x = event.clientX - drag.dx;
    y = event.clientY - drag.dy;
    draw();
  };
  surface.onlostpointercapture = () => {
    drag = null;
    surface.classList.remove("moving");
  };
  return { fit, resize, refresh, hand };
}

// src/automation-view.js
var phases = {
  starting: "\u51C6\u5907\u4E2D",
  analysis: "\u5206\u6790\u6027\u80FD\u70ED\u70B9\u4E0E\u6E90\u7801",
  lookup: "\u67E5\u9605\u516C\u5F00\u77E5\u8BC6\u5E93",
  capture_check: "\u6838\u5BF9\u8865\u91C7\u6761\u4EF6",
  capture: "\u5728\u672C\u8F6E GPU \u4E0A\u8865\u91C7\u6570\u636E",
  capture_analysis: "\u5206\u6790\u8865\u91C7\u7ED3\u679C",
  coding: "\u7F16\u5199\u8865\u4E01",
  validating: "\u68C0\u67E5\u5019\u9009\u6587\u4EF6",
  approval: "\u7B49\u5F85\u8865\u4E01\u5BA1\u6279",
  measuring: "\u5B9E\u6D4B\u8865\u4E01\u6548\u679C",
  repair: "\u4FEE\u590D\u8865\u4E01",
  review: "\u590D\u6838\u5019\u9009",
  acceptance: "\u6B63\u5F0F\u9A8C\u8BC1\u4E2D",
  idle_timeout: "\u8FDE\u7EED 10 \u5206\u949F\u65E0\u8FDB\u5C55\uFF0C\u5F00\u53D1\u5DF2\u505C\u6B62",
  probe_timeout: "GPU \u5B9E\u6D4B\u8D85\u65F6\uFF0C\u5DF2\u786E\u8BA4\u505C\u6B62",
  published: "\u5DF2\u53D1\u5E03\u5019\u9009",
  rejected: "\u5DF2\u62D2\u7EDD\u8865\u4E01",
  held: "\u7B49\u5F85\u5904\u7406",
  expired: "\u5DF2\u8FBE\u65F6\u95F4\u4E0A\u9650",
  done: "\u81EA\u52A8\u63A8\u8FDB\u7ED3\u675F",
  paused: "\u5DF2\u6682\u505C"
};
var active = /* @__PURE__ */ new Set([
  "starting",
  "analysis",
  "lookup",
  "capture_check",
  "capture",
  "capture_analysis",
  "coding",
  "validating",
  "approval",
  "measuring",
  "repair",
  "review",
  "published",
  "acceptance"
]);
var files = ["plan.json", "patch.py", "functions.py"];
var results = {
  coding: "\u7F16\u5199\u8865\u4E01",
  validating: "\u9759\u6001\u6821\u9A8C\u4E2D",
  invalid: "\u9759\u6001\u6821\u9A8C\u672A\u901A\u8FC7",
  approval: "\u7B49\u5F85\u5BA1\u6279",
  rejected: "\u5DF2\u62D2\u7EDD",
  measuring: "\u5B9E\u6D4B\u4E2D",
  failed: "\u5B9E\u6D4B\u5931\u8D25",
  passed: "\u5B9E\u6D4B\u901A\u8FC7",
  unknown: "\u6267\u884C\u72B6\u6001\u672A\u77E5",
  timeout: "GPU \u5B9E\u6D4B\u8D85\u65F6\uFF0C\u5DF2\u786E\u8BA4\u505C\u6B62"
};
function automating(run) {
  return active.has(run.automation?.phase);
}
function automationLabel({ phase, attempt, attempts, inflight, demand_inflight }) {
  if (phase === "held" && demand_inflight) return "\u8865\u91C7\u7ED3\u679C\u672A\u77E5\uFF0C\u4E0D\u80FD\u7EED\u8DD1";
  if (phase === "held" && inflight) return "GPU \u5B9E\u6D4B\u7ED3\u679C\u672A\u77E5\uFF0C\u4E0D\u80FD\u91CD\u8BD5";
  if ((phase === "coding" || phase === "repair") && attempt < attempts) return `${phases[phase]} \xB7 \u7B2C ${attempt + 1} \u7248`;
  return Object.hasOwn(phases, phase) ? phases[phase] : "\u72B6\u6001\u5F85\u6838\u5BF9";
}
function submissionLabel(attempt, limit) {
  const maximum = Number.isInteger(limit) && limit >= attempt ? ` / ${limit}` : "";
  return `\u5DF2\u63D0\u4EA4\u68C0\u67E5 ${attempt}${maximum} \u6B21`;
}
var developmentHint = "\u8865\u4E01\u63D0\u4EA4\u5E76\u8FDB\u5165\u68C0\u67E5\u624D\u8BA1\u6B21\uFF0C\u8865\u91C7\u548C\u672A\u5B8C\u6210\u7684\u8349\u7A3F\u4E0D\u8BA1\u6B21\u3002\u7F16\u5199\u65F6\u8FDE\u7EED 10 \u5206\u949F\u65E0\u8FDB\u5C55\u5C31\u505C\u6B62\u3002\u91CD\u590D\u8BFB\u53D6\u548C\u65E5\u5FD7\u8F93\u51FA\u4E0D\u7B97\u8FDB\u5C55\u3002\u6BCF\u6B21 GPU \u5F00\u53D1\u5B9E\u6D4B\u6700\u591A 30 \u5206\u949F\u3002";
var captureChoices = {
  off: ["\u5173\u95ED\u81EA\u52A8\u8865\u91C7", "\u4E0D\u4E3A\u8865\u91C7\u989D\u5916\u5360\u7528 GPU\uFF0C\u4E0D\u5F71\u54CD\u5E38\u89C4\u6D4B\u91CF\u3002"],
  once: ["\u4EC5\u5141\u8BB8\u4E00\u6B21\u6295\u5F71\u8865\u91C7", "\u4EC5\u9650\u5355\u5361 SM120\u3001Qwen3.5 BF16\uFF08\u9690\u85CF\u7EF4\u5EA6 4096\u3001\u4E2D\u95F4\u7EF4\u5EA6 12288\uFF09\u3002S2 \u6279\u6B21\u5F52\u56E0\u8986\u76D6\u7387\u81F3\u5C11 95% \u4E14\u89E3\u7801\u6295\u5F71\u70ED\u70B9\u8FBE\u5230\u521D\u7B5B\u95E8\u69DB\u65F6\uFF0C\u81EA\u52A8\u4F7F\u7528\u672C\u8F6E GPU \u56DE\u653E\u539F\u7248\uFF0C\u6700\u591A\u4E00\u6B21\u3002"],
  on_demand: ["\u5141\u8BB8 AI \u6309\u9700\u591A\u6B21\u8865\u91C7\uFF08\u63A8\u8350\uFF09", "\u4FDD\u7559\u7B26\u5408\u6761\u4EF6\u7684\u4E00\u6B21\u6295\u5F71\u8865\u91C7\u3002\u5355\u5361\u4E14 S2 \u7684 NVTX \u6279\u6B21\u5F52\u56E0\u8986\u76D6\u7387\u81F3\u5C11 95% \u65F6\uFF0CAI \u8FD8\u53EF\u5728\u9884\u7B97\u5185\u5BF9\u524D 100 \u4E2A\u89E3\u7801\u70ED\u70B9\u591A\u6B21\u7533\u8BF7\u8865\u91C7\u3002\u4F18\u5148\u79BB\u7EBF\u5206\u6790\u539F\u8FFD\u8E2A\uFF1B\u8FFD\u8E2A\u7F3A\u5931\u6216\u7533\u8BF7\u72EC\u7ACB\u56DE\u653E\u65F6\uFF0C\u4F7F\u7528\u672C\u8F6E GPU \u56DE\u653E\u539F\u7248\u7684\u5B8C\u6574\u51BB\u7ED3\u8D1F\u8F7D\uFF0C\u65E0\u9700\u518D\u6B21\u786E\u8BA4\uFF0C\u53EF\u80FD\u589E\u52A0\u8017\u65F6\u548C\u8D39\u7528\u3002\u540C\u4E00\u5B9E\u9645\u65B9\u5F0F\u3001\u540C\u4E00\u884C\u7684\u7ED3\u679C\u4F1A\u590D\u7528\uFF0C\u8FDE\u7EED\u4E24\u6B21\u5168\u90E8\u590D\u7528\u5219\u6682\u505C\u5F00\u53D1\u3002"]
};
function mountCaptureChoice(select, hint) {
  for (const [value, [label2]] of Object.entries(captureChoices)) select.add(new Option(label2, value));
  function describe() {
    hint.textContent = captureChoices[select.value][1] + "\u8865\u91C7\u6388\u6743\u4E0E\u8865\u4E01\u5BA1\u6279\u76F8\u4E92\u72EC\u7ACB\u3002";
  }
  select.onchange = describe;
  return {
    reset(disabled = false) {
      select.disabled = disabled;
      select.value = "once";
      describe();
    },
    payload() {
      return select.value === "on_demand" ? { auto_capture: true, capture_policy: "on_demand" } : { auto_capture: select.value === "once" };
    }
  };
}
function captureAuthorization(run) {
  const allowed = run.auto_capture ?? run.automation?.auto_capture;
  if (allowed === true) return (run.capture_policy ?? run.automation?.capture_policy) === "on_demand" ? "\u5DF2\u6388\u6743\uFF08AI \u6309\u9700\u591A\u6B21\uFF09" : "\u5DF2\u6388\u6743\uFF08\u6700\u591A\u4E00\u6B21\uFF09\xB7 \u4EC5\u6295\u5F71";
  if (allowed === false) return "\u672A\u6388\u6743";
  return "";
}
function captureSummary(run) {
  const permission = captureAuthorization(run);
  if (!permission || run.candidate_policy !== "research_only") return "";
  const result = (run.auto_capture ?? run.automation?.auto_capture) === true && run.automation?.capture_result;
  const outcome = result === "available" ? " \xB7 \u6295\u5F71\u8865\u91C7\u8BC1\u636E\u53EF\u7528" : result === "not_applicable" ? " \xB7 \u6295\u5F71\u8865\u91C7\u672C\u8F6E\u4E0D\u9002\u7528" : "";
  return `\u521B\u5EFA\u65F6\u81EA\u52A8\u8865\u91C7\uFF1A${permission}${outcome}`;
}
var captureStates = {
  checking: "\u6838\u5BF9\u4E2D",
  replay: "GPU \u56DE\u653E\u4E2D",
  analysis: "\u5206\u6790\u4E2D",
  completed: "\u5DF2\u5B8C\u6210",
  reused: "\u5168\u90E8\u590D\u7528",
  unknown: "\u7ED3\u679C\u672A\u77E5",
  blocked: "\u5DF2\u963B\u6B62"
};
var captureMode = (mode) => mode === "latency" ? "\u79BB\u7EBF\u5206\u6790" : "GPU \u56DE\u653E";
var captureState = (status) => Object.hasOwn(captureStates, status) ? captureStates[status] : "\u5F85\u6838\u5BF9";
function captureActivity(run) {
  const history = run.automation?.mode === "autonomous" ? run.automation.capture_history : run.s3?.capture_history;
  const last = history?.at(-1);
  if (!last) return "";
  const reuse = last.reused?.length ? `\u590D\u7528 ${last.reused.length} \u884C` : "";
  const mode = last.status !== "replay" && last.actual_mode && captureMode(last.actual_mode);
  return [`\u6309\u9700\u8865\u91C7 #${history.length}`, captureState(last.status), mode, reuse].filter(Boolean).join(" \xB7 ");
}
var statSources = /* @__PURE__ */ new WeakMap();
function renderStats(container, rows) {
  rows.forEach((row, i) => {
    const line = container.children[i] || el(container, "p");
    const text2 = `S2 \u7B2C ${row.line} \u884C \xB7 ${row.count} \u6B21\u8C03\u7528 \xB7 \u6279\u91CF ${row.bs} \xB7 \u603B\u8BA1 ${row.total_ms} ms
\u8017\u65F6\uFF08\u03BCs\uFF09 \u5747\u503C ${row.mean_us} \xB7 P50 ${row.p50_us} \xB7 P95 ${row.p95_us} \xB7 \u6700\u5927 ${row.max_us}
\u4E0A\u4E0B\u6587\u957F\u5EA6\uFF08\u6700\u5C0F / P50 / \u6700\u5927\uFF09 ${row.ctx_min} / ${row.ctx_p50} / ${row.ctx_max}`;
    if (statSources.get(line) !== text2) {
      statSources.set(line, text2);
      line.replaceChildren(...text2.split(/(\n)/));
    }
  });
  while (container.childElementCount > rows.length) container.lastChild.remove();
}
function captureRow(list, number, open) {
  const item = document.createElement("details");
  list.prepend(item);
  const heading = el(item, "summary");
  const body = el(item, "div");
  const modes = el(body, "p", "", "muted");
  const lines = el(body, "p");
  const reason = raw("");
  el(body, "p", "\u539F\u56E0\uFF1A", "diagnostic").append(reason);
  const result = el(body, "p", "", "capture-outcome");
  const stats = el(body, "div", "", "capture-stats");
  item.open = open;
  let rows;
  item.ontoggle = () => {
    if (item.open) renderStats(stats, rows);
  };
  return {
    item,
    update(entry) {
      const { attempt, mode, actual_mode, status, collected, reused } = entry;
      const version = attempt ? ` \xB7 \u7B2C ${attempt} \u7248\u8349\u7A3F` : "";
      heading.textContent = `\u8BF7\u6C42 #${number}${version} \xB7 ${captureState(status)}`;
      heading.classList.toggle("dev-reason", status === "unknown" || status === "blocked");
      modes.textContent = `\u7533\u8BF7\uFF1A${mode === "latency" ? "\u8017\u65F6\u5206\u5E03" : "\u72EC\u7ACB\u56DE\u653E"}` + (actual_mode ? ` \xB7 \u5B9E\u9645\uFF1A${captureMode(actual_mode)}` : "");
      lines.textContent = `S2 \u70ED\u70B9\u884C\uFF1A${entry.lines.join("\u3001")}`;
      reason.textContent = entry.reason;
      result.textContent = [collected?.length && `\u65B0\u589E\u884C\uFF1A${collected.join("\u3001")}`, reused?.length && `\u590D\u7528\u884C\uFF1A${reused.join("\u3001")}`].filter(Boolean).join(" \xB7 ");
      rows = entry.rows ?? [];
      if (item.open) renderStats(stats, rows);
    }
  };
}
function mountCaptureHistory(section) {
  const title = el(section, "h3");
  el(section, "p", "\u540C\u4E00\u7248\u8349\u7A3F\u53EF\u591A\u6B21\u8BF7\u6C42\uFF0C\u4E0D\u6263\u5F00\u53D1\u6B21\u6570\u3002\u8865\u91C7\u7ED3\u679C\u4EC5\u7528\u4E8E\u5B9A\u4F4D\u70ED\u70B9\uFF0C\u4E0D\u4EE3\u8868\u63D0\u901F\u3002", "muted");
  const list = el(section, "div");
  const records = [];
  let owner;
  return (id, history = []) => {
    if (owner !== id) {
      owner = id;
      list.replaceChildren();
      records.length = 0;
    }
    section.hidden = !history.length;
    while (records.length > history.length) records.pop().item.remove();
    if (section.hidden) return;
    title.textContent = `\u6309\u9700\u8865\u91C7\u8BB0\u5F55 \xB7 ${history.length} \u6B21\u8BF7\u6C42`;
    const samples = { latency: /* @__PURE__ */ new Map(), replay: /* @__PURE__ */ new Map() };
    history.forEach((entry, i) => {
      const row = records[i] ??= captureRow(list, i + 1, i === history.length - 1);
      const mode = samples[entry.actual_mode];
      if (mode) {
        for (const sample of entry.rows ?? []) mode.set(sample.line, sample);
        if (entry.reused?.length) {
          const rows = entry.lines.map((line) => mode.get(line)).filter(Boolean);
          return row.update({ ...entry, rows });
        }
      }
      row.update(entry);
    });
  };
}
function unavailable({ agent, managed, remote, ready, configured }) {
  if (!managed || !remote || !ready || !configured) return "AGH \u81EA\u4E3B\u5F00\u53D1\u9700\u8981\u6258\u7BA1 SSH\u3002\u8BF7\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883\u300D\u521D\u59CB\u5316\u5DE5\u4F5C\u533A\u5E76\u542F\u7528 L3\u3002";
  if (agent?.owner !== true) return "\u4EC5 AGH \u6240\u6709\u8005\u53EF\u4F7F\u7528 AGH \u6A21\u578B\u81EA\u4E3B\u5F00\u53D1\u3002";
  if (agent.engine !== "agh" || !agent.ready) return "\u5982\u9700\u81EA\u4E3B\u5F00\u53D1\uFF0C\u8BF7\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883\u300D\u6D4B\u8BD5\u5E76\u4FDD\u5B58 AGH \u6A21\u578B\u3002";
  return "";
}
function mountOptimization($, { settings, openWorkspace, openAgent }, changed) {
  const fields2 = $("optimization-fields"), options = $("autonomous-options");
  const capture = mountCaptureChoice($("create-auto-capture"), $("capture-hint"));
  const setup = $("optimization-setup");
  $("development-hint").textContent = developmentHint;
  const attempts = $("attempts"), hours = $("hours"), consent = $("source-consent");
  const approval = $("patch-approval"), execution = $("execution-consent");
  const managedAgent = () => settings().agent?.engine === "agh";
  const automatic = () => managedAgent() && approval.value === "auto";
  const blocked = () => managedAgent() ? unavailable(settings()) : settings().remote ? "OpenCode \u5728 SSH \u6A21\u5F0F\u4E0B\u4EC5\u652F\u6301\u590D\u6838\uFF0C\u4E0D\u80FD\u81EA\u4E3B\u5F00\u53D1\u65B0\u8865\u4E01\u3002\u8BF7\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883\u300D\u542F\u7528\u6258\u7BA1 SSH \u548C AGH \u52A9\u624B\uFF0C\u6216\u6539\u7528\u540C\u673A Linux \u4E0A\u7684 OpenCode\u3002" : "";
  function clearConsent() {
    consent.checked = execution.checked = false;
  }
  function syncApproval() {
    execution.parentElement.hidden = execution.disabled = !automatic();
  }
  function reset() {
    const config = settings();
    const reason = blocked();
    const agh = managedAgent();
    options.hidden = options.disabled = !agh || Boolean(reason);
    capture.reset(Boolean(reason));
    setup.hidden = !reason;
    $("development-hint").hidden = Boolean(reason);
    const workspace = !config.remote || !config.managed || !config.ready;
    setup.textContent = workspace ? "\u914D\u7F6E\u6258\u7BA1 SSH" : "\u914D\u7F6E AGH \u52A9\u624B";
    setup.onclick = workspace ? openWorkspace : openAgent;
    $("optimization-title").textContent = agh ? "AGH \u81EA\u4E3B\u5F00\u53D1" : "OpenCode \u517C\u5BB9\u6A21\u5F0F";
    const note = $("optimization-note");
    note.classList.toggle("dev-reason", Boolean(reason));
    note.textContent = reason || (agh ? "\u6309\u672C\u8F6E\u5B9E\u6D4B\u70ED\u70B9\u67E5\u9605\u516C\u5F00\u8D44\u6599\uFF0C\u7F16\u5199\u65B0\u8865\u4E01\uFF0C\u53EA\u4E0E\u539F\u7248\u5BF9\u6BD4\u3002\u8865\u4E01\u5BA1\u6279\u4E0D\u66FF\u4EE3\u6B63\u5F0F\u9A8C\u6536\u3002" : "\u540C\u673A Linux \u4E0A\u7684 OpenCode \u53EF\u6309\u672C\u8F6E\u70ED\u70B9\u67E5\u9605\u516C\u5F00\u8D44\u6599\uFF0C\u7F16\u5199\u65B0\u8865\u4E01\u5E76\u4E0E\u539F\u7248\u5BF9\u6BD4\u3002\u5F00\u53D1\u65F6\u53EF\u80FD\u5411\u6A21\u578B\u670D\u52A1\u53D1\u9001\u6846\u67B6\u6E90\u7801\u3002");
    attempts.value = attempts.defaultValue;
    hours.value = hours.defaultValue;
    approval.value = "manual";
    clearConsent();
    const agent = config.agent;
    $("optimization-model").textContent = agh && !reason ? `${agent.route} / ${agent.model}` : "";
    syncApproval();
  }
  function valid() {
    return !blocked() && (!managedAgent() || consent.checked && attempts.validity.valid && hours.validity.valid && (approval.value === "manual" || automatic() && execution.checked));
  }
  fields2.oninput = (event) => {
    if (event.target === attempts || event.target === hours) execution.checked = false;
    if (event.target === approval) {
      clearConsent();
      syncApproval();
    }
    changed();
  };
  return {
    fields: fields2,
    reset,
    valid,
    clearConsent,
    blocked,
    payload() {
      if (!managedAgent()) return capture.payload();
      return {
        optimization: "autonomous",
        ...capture.payload(),
        attempts: attempts.valueAsNumber,
        hours: hours.valueAsNumber,
        sourceConsent: "yes",
        approval: approval.value,
        ...automatic() && execution.checked ? { executionConsent: "yes" } : {}
      };
    }
  };
}
function filePreviews(container) {
  return files.map((name) => {
    const box2 = document.createElement("details");
    box2.translate = false;
    const title = document.createElement("summary");
    title.textContent = name;
    const code = document.createElement("pre");
    box2.append(title, code);
    container.append(box2);
    return { box: box2, code, name };
  });
}
function historyRow(runId, { attempt, hasDrafts, digest }, request) {
  const row = document.createElement("article");
  const heading = document.createElement("strong"), detail = document.createElement("p");
  const metadata = document.createElement("p");
  detail.className = "diagnostic";
  metadata.className = "muted";
  row.append(heading, detail, metadata);
  if (digest) {
    const hash = document.createElement("p");
    hash.className = "run-id";
    hash.textContent = `\u5019\u9009\u5305 SHA-256\uFF1A${digest}`;
    row.append(hash);
  }
  if (hasDrafts) {
    const box2 = document.createElement("details"), title = document.createElement("summary");
    title.textContent = `\u67E5\u770B\u7B2C ${attempt} \u7248\u4EE3\u7801`;
    const content = document.createElement("div");
    box2.append(title, content);
    row.append(box2);
    box2.ontoggle = async function load() {
      if (!box2.open || !row.isConnected) return;
      box2.ontoggle = null;
      content.textContent = "\u8BFB\u53D6\u4E2D\u2026";
      try {
        const { drafts } = await request(`/agent/attempt/${encodeURIComponent(runId)}/${attempt}`);
        if (!row.isConnected) return;
        content.replaceChildren();
        for (const { name, code } of filePreviews(content)) {
          code.textContent = drafts[name];
        }
      } catch (error) {
        content.textContent = `\u8BFB\u53D6\u5931\u8D25\uFF1A${error.message}\u3002\u6536\u8D77\u540E\u91CD\u65B0\u5C55\u5F00\u53EF\u91CD\u8BD5\u3002`;
        box2.ontoggle = load;
      }
    };
  }
  return {
    row,
    runId,
    attempt,
    digest,
    hasDrafts,
    update({ status, detail: message, candidate, approvedAt }) {
      heading.textContent = `\u7B2C ${attempt} \u7248 \xB7 ${results[status]}`;
      detail.textContent = message;
      metadata.replaceChildren();
      if (candidate) metadata.append("\u5019\u9009 ", raw(candidate));
      if (approvedAt != null) {
        if (candidate) metadata.append(" \xB7 ");
        metadata.append("\u6388\u6743\u65F6\u95F4 ", formatDate(metadata, new Date(approvedAt * 1e3), "datetime"));
      }
    }
  };
}
function mountAutomation($, { settings, signal, isVisible, notice, request }, post, refresh) {
  const panel = $("automation"), actions = $("patch-actions"), confirm = $("patch-reviewed");
  const approve = $("approve-patch"), reject = $("reject-patch");
  const previews = filePreviews($("patch-files"));
  const renderCaptures = mountCaptureHistory($("automation-captures"));
  const rows = [];
  $("automation-rules").querySelector("p").textContent = developmentHint;
  function renderHistory(runId, history = []) {
    $("attempt-history").hidden = !history.length;
    while (rows.length > history.length) rows.pop().row.remove();
    history.forEach((entry, index) => {
      const item = rows[index];
      if (!item || item.runId !== runId || item.attempt !== entry.attempt || item.digest !== entry.digest || item.hasDrafts !== entry.hasDrafts) {
        const next = historyRow(runId, entry, request);
        if (item) item.row.replaceWith(next.row);
        else $("attempt-list").append(next.row);
        rows[index] = next;
      }
      rows[index].update(entry);
    });
  }
  let current, pending2, submitted;
  function invalidate() {
    current = null;
    confirm.checked = false;
    actions.hidden = true;
  }
  function clear() {
    invalidate();
    renderHistory(null);
    renderCaptures(null);
  }
  function render(run, fresh, readOnly) {
    const info = run.automation;
    const autonomous = info?.mode === "autonomous";
    panel.hidden = Boolean(run.task_managed) || !autonomous && info?.mode !== "reuse";
    if (panel.hidden) return clear();
    const automatic = info.approval === "auto";
    renderHistory(run.run_id, autonomous ? info.history : []);
    renderCaptures(run.run_id, autonomous ? info.capture_history : []);
    const { phase, attempt, attempts, hours, hash, drafts, logs } = info;
    const same = current?.runId === run.run_id && current.hash === hash;
    if (!same || !fresh || phase !== "approval") invalidate();
    $("automation-title").textContent = autonomous ? "AGH \u81EA\u4E3B\u5F00\u53D1" : "\u590D\u7528\u5DF2\u6709\u5019\u9009\uFF08\u5386\u53F2\u5B9E\u9A8C\uFF09";
    $("automation-phase").textContent = automationLabel(info);
    $("automation-phase").classList.toggle("dev-reason", ["idle_timeout", "probe_timeout", "held"].includes(phase));
    $("automation-rules").hidden = !autonomous;
    const policy = automatic ? "\u81EA\u52A8\u5BA1\u6279\uFF08\u4EC5\u672C\u6B21\u5B9E\u9A8C\uFF09" : "\u9010\u7248\u4EBA\u5DE5\u5BA1\u6279";
    $("automation-budget").textContent = (autonomous ? `${submissionLabel(attempt, attempts)} \xB7 ${policy} \xB7 ` : "") + `\u81EA\u52A8\u63A8\u8FDB\u4E0A\u9650 ${hours} \u5C0F\u65F6`;
    $("automation-capture").textContent = captureSummary(run);
    $("automation-detail").textContent = info.detail || "";
    $("automation-log").hidden = !logs?.length;
    $("automation-log").querySelector("pre").textContent = Array.isArray(logs) ? logs.join("\n") : logs || "";
    $("patch-hash").textContent = hash && !automatic ? `\u5BA1\u6279 SHA-256\uFF1A${hash}` : "";
    let complete = true;
    for (const { box: box2, code, name } of previews) {
      const source = drafts?.[name];
      box2.hidden = typeof source !== "string" || !source.trim();
      if (box2.hidden) complete = false;
      if (code.textContent !== source) {
        code.textContent = box2.hidden ? "" : source;
        confirm.checked = false;
        box2.open = false;
      }
    }
    const waiting = !readOnly && autonomous && !automatic && phase === "approval";
    $("patch-title").hidden = !hash && !files.some((name) => drafts?.[name]);
    $("patch-title").textContent = attempt ? `\u7B2C ${attempt} \u7248 \xB7 ${readOnly ? "\u5386\u53F2\u8865\u4E01" : waiting ? "\u5F53\u524D\u5F85\u5BA1\u6279\u8865\u4E01" : "\u5DF2\u63D0\u4EA4\u8865\u4E01"}` : "\u672A\u63D0\u4EA4\u7684\u8349\u7A3F";
    $("patch-warning").hidden = !waiting;
    const reason = !fresh ? "\u6B63\u5728\u6838\u5BF9\u6700\u65B0\u5BA1\u6279\u72B6\u6001\u3002" : settings().agent?.owner !== true ? "\u4EC5 AGH \u6240\u6709\u8005\u53EF\u5BA1\u6279\u8865\u4E01\u3002" : unavailable(settings()) ? "\u5F53\u524D\u914D\u7F6E\u4E0D\u652F\u6301\u6B64\u5B9E\u9A8C\uFF0C\u8BF7\u6062\u590D\u5B9E\u9A8C\u4F7F\u7528\u7684 AGH \u6A21\u578B\u548C\u670D\u52A1\u5668\u3002" : !/^[a-f0-9]{64}$/.test(hash) ? "\u672A\u6536\u5230\u6709\u6548\u7684\u8865\u4E01\u6458\u8981\uFF0C\u65E0\u6CD5\u5BA1\u6279\u3002" : submitted?.runId === run.run_id && submitted.hash === hash ? "\u5DF2\u63D0\u4EA4\u51B3\u5B9A\uFF0C\u6B63\u5728\u7B49\u5F85\u72B6\u6001\u66F4\u65B0\u3002" : "";
    $("patch-blocked").textContent = waiting ? reason || (!complete ? "\u672A\u6536\u5230\u5B8C\u6574\u65B9\u6848\u548C\u4EE3\u7801\uFF0C\u53EA\u80FD\u62D2\u7EDD\u6B64\u7248\u672C\u3002" : "") : "";
    if (!waiting || reason) return invalidate();
    current = { runId: run.run_id, hash, complete };
    actions.hidden = false;
    confirm.parentElement.hidden = !complete;
    buttons();
  }
  function buttons() {
    actions.disabled = Boolean(pending2);
    approve.disabled = !current?.complete || !confirm.checked;
  }
  async function decide(decision) {
    if (!current || pending2 || signal.aborted || !isVisible() || decision === "approve" && approve.disabled) return;
    const { runId, hash } = current;
    pending2 = current;
    buttons();
    try {
      const result = await post("/agent/decision", { runId, hash, decision });
      if (!result?.ok) throw Error("\u672A\u6536\u5230\u6709\u6548\u5BA1\u6279\u56DE\u6267\uFF0C\u8BF7\u5237\u65B0\u540E\u6838\u5BF9\u3002");
      submitted = { runId, hash };
      if (current?.runId === runId && current.hash === hash) notice();
    } catch (error) {
      if (current?.runId === runId && current.hash === hash) notice(error.message, true);
    } finally {
      pending2 = null;
      buttons();
      if (current?.runId === runId && current.hash === hash) {
        invalidate();
        refresh(runId);
      }
    }
  }
  confirm.onchange = buttons;
  approve.onclick = () => decide("approve");
  reject.onclick = () => decide("reject");
  return { render, invalidate, clear };
}

// src/spectrum.js
var outer = 231;
var inner = 164;
var depth = 29;
var palette = [
  ["var(--sp-cyan)", "#0089bc", "#cdffff"],
  ["var(--sp-violet)", "#6736df", "#eee3ff"],
  ["var(--sp-amber)", "#d36915", "#fff0c7"],
  ["var(--sp-slate)", "#345686", "#c2d8f9"]
];
var instance = 0;
var round = (n) => Math.round(n * 100) / 100;
function point(r, angle, drop = 0) {
  const a = angle * Math.PI / 180;
  return `${round(r * Math.cos(a))} ${round(r * Math.sin(a) + drop)}`;
}
function curve(r, a, b, drop = 0) {
  if (Math.abs(b - a) >= 360) {
    const mid = (a + b) / 2;
    return curve(r, a, mid, drop) + curve(r, mid, b, drop);
  }
  return `A${r} ${r} 0 ${Math.abs(b - a) > 180 ? 1 : 0} ${b > a ? 1 : 0} ${point(r, b, drop)}`;
}
var arc = (r, a, b, drop = 0) => `M${point(r, a, drop)}${curve(r, a, b, drop)}`;
var band = (r, s, a, b) => `${arc(r, a, b)}L${point(s, b)}${curve(s, b, a)}Z`;
function marks(a, b, step, draw) {
  let d = "";
  for (let i = Math.floor(a / step); i * step > b; --i) d += draw(i * step, i);
  return d;
}
var scale = marks(360, 0, 2, (a, i) => `M${point(244, a)}L${point(i % 15 === 0 ? 258 : i % 5 === 0 ? 252 : 247, a)}`);
var indices = marks(360, 0, 30, (a) => arc(261, a - 1.6, a + 1.6));
var dust = marks(360, 0, 3, (a, i) => `M${point(252 + i * 73 % 37, a + Math.sin(i) * 4)}h.1`);
var satellites = marks(360, 0, 15, (a, i) => `M${point(276 + i * 7 % 15, a + 4)}h.1`);
var sweep = `<g class="agh-sp-sweep">
  <path d="${arc(241, 0, 28)}${arc(241, 180, 208)}" stroke="var(--sp-gauge)" stroke-width="1.4" opacity=".44"/>
  <path d="${arc(241, 0, 6)}${arc(241, 180, 186)}" stroke="var(--sp-beacon)" stroke-width="2"/>
  <path d="M241 0h.1M-241 0h.1" stroke="#fff" stroke-linecap="round" stroke-width="4"/>
</g>`;
function glass(id, [tint, deep, light]) {
  return `<radialGradient id="${id}-face" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="231">
    <stop offset=".71" stop-color="${light}" stop-opacity=".83"/>
    <stop offset=".725" stop-color="${tint}" stop-opacity=".72"/>
    <stop offset=".746" stop-color="${deep}" stop-opacity=".56"/>
    <stop offset=".78" stop-color="${tint}" stop-opacity=".42"/>
    <stop offset=".85" stop-color="${deep}" stop-opacity=".51"/>
    <stop offset=".94" stop-color="${tint}" stop-opacity=".55"/>
    <stop offset=".972" stop-color="${tint}" stop-opacity=".79"/>
    <stop offset=".985" stop-color="${deep}" stop-opacity=".62"/>
    <stop offset="1" stop-color="${light}" stop-opacity=".88"/>
  </radialGradient>
  <linearGradient id="${id}-edge" gradientUnits="userSpaceOnUse" x1="-231" x2="231">
    <stop stop-color="${tint}" stop-opacity=".6"/>
    <stop offset=".07" stop-color="${deep}" stop-opacity=".18"/>
    <stop offset=".23" stop-color="${tint}" stop-opacity=".44"/>
    <stop offset=".36" stop-color="${deep}" stop-opacity=".38"/>
    <stop offset=".59" stop-color="${deep}" stop-opacity=".16"/>
    <stop offset=".75" stop-color="${tint}" stop-opacity=".55"/>
    <stop offset=".81" stop-color="${deep}" stop-opacity=".33"/>
    <stop offset=".95" stop-color="${deep}" stop-opacity=".17"/>
    <stop offset="1" stop-color="${tint}" stop-opacity=".72"/>
  </linearGradient>
  <radialGradient id="${id}-flare">
    <stop stop-color="#fff"/>
    <stop offset=".12" stop-color="${light}" stop-opacity=".83"/>
    <stop offset=".32" stop-color="${tint}" stop-opacity=".46"/>
    <stop offset="1" stop-color="${tint}" stop-opacity="0"/>
  </radialGradient>`;
}
function flare(id, r, a, size2) {
  return `<g transform="translate(${point(r, a)}) scale(${size2})" fill="url(#${id}-flare)" stroke="none">
    <circle r="22"/><ellipse rx="35" ry="2.1"/><ellipse ry="11" rx="1.3"/><circle r="2.1" fill="#fff"/>
  </g>`;
}
function wall(id, r, a, b) {
  if (a <= b) return "";
  const d = `${arc(r, a, b)}v${depth}${curve(r, b, a, depth)}Z`;
  const flutes = marks(a, b, 1.5, (t) => `M${point(r, t, 3)}v${depth - 7}`);
  return `<path d="${d}" fill="var(--sp-wall)" fill-opacity=".9"/>
    <path d="${d}" fill="url(#${id}-edge)" stroke="currentColor" stroke-opacity=".58"/>
    <path d="${flutes}" stroke="currentColor" stroke-width=".6" opacity=".22"/>
    <path d="${arc(r, a, b, 4)}${arc(r, a, b, depth - 5)}" stroke="currentColor" opacity=".41"/>
    <path d="${arc(r, a, b, depth - 2)}" stroke="currentColor" stroke-width="2.5" opacity=".26"/>
    <path d="${arc(r, a, b, depth - 9)}" stroke="currentColor" stroke-dasharray="1 4" opacity=".46"/>`;
}
function sector(prefix, i, start, end, measured2, selected) {
  const id = `${prefix}-${i}`;
  const [tint, deep, light] = palette[i];
  const active2 = measured2 && selected === i;
  const emphasis = !measured2 ? 0.72 : selected < 0 || active2 ? 1 : 0.58;
  const gap = start - end === 360 ? 0 : Math.min(0.95, (start - end) * 0.09);
  const a = start - gap, b = end + gap;
  const at = (f) => a + (b - a) * f;
  const top = band(outer, inner, a, b);
  const cap = (t) => `<path d="M${point(inner, t)}L${point(outer, t)}v${depth}L${point(inner, t, depth)}Z" fill="${deep}" fill-opacity=".56" stroke="${tint}" stroke-opacity=".73"/>`;
  const cuts = marks(a, b, 1.5, (t, n) => `M${point(222, t)}L${point(n % 10 === 0 ? 201 : n % 5 === 0 ? 208 : 216, t)}`);
  const ribs = marks(a, b, 7.5, (t) => `M${point(173, t)}L${point(222, t)}`);
  const attributes2 = measured2 ? `data-sector="${i}" style="pointer-events:visiblePainted;cursor:pointer"` : "";
  return {
    defs: glass(id, palette[i]),
    glow: `<path d="${arc(198, a, b, 10)}" stroke="${tint}" stroke-width="77" opacity="${emphasis * (active2 ? 0.72 : 0.43)}"/>`,
    caps: gap ? `${Math.cos(a * Math.PI / 180) > 0 ? cap(a) : ""}${Math.cos(b * Math.PI / 180) < 0 ? cap(b) : ""}` : "",
    sides: `<g color="${tint}" opacity="${emphasis}">
      ${wall(id, inner, a, Math.max(b, -180))}
      ${wall(id, inner, Math.min(a, -360), b)}
      ${wall(id, outer, Math.min(a, -180), Math.max(b, -360))}
    </g>`,
    face: `<g class="agh-sp-plate" opacity="${emphasis}" color="${tint}">
      <path d="${top}" fill="var(--sp-face)" fill-opacity=".65"/>
      <path d="${top}" ${attributes2} fill="url(#${id}-face)" stroke="${light}" stroke-width="${active2 ? 2 : 1.1}" stroke-opacity="${gap ? 0.91 : 0}"/>
      <path class="agh-sp-light" d="${top}" fill="${tint}" opacity="${active2 ? 0.26 : 0}"/>
      <path d="${top}" fill="url(#${prefix}-reflection)"/>
      <path d="${ribs}" stroke="${light}" stroke-width=".65" opacity=".24"/>
      <path d="${cuts}" stroke="${light}" stroke-width=".95" opacity=".71"/>
      <path d="${arc(224, a, b)}${arc(171, a, b)}" stroke="${light}" stroke-width=".85" opacity=".64"/>
      <path d="${arc(177, a, b)}" stroke="${light}" stroke-dasharray="1 3" opacity=".58"/>
      <path d="${arc(192, a, b)}${arc(195, a, b)}" stroke="currentColor" stroke-width=".8" opacity=".54"/>
      <path d="${arc(outer, a, b)}${arc(inner, a, b)}" stroke="${light}" stroke-width="1.45" opacity=".87"/>
      <path d="${arc(229, at(0.09), at(0.28))}${arc(166, at(0.53), at(0.81))}" stroke="#fff" stroke-width="1.65" opacity=".83"/>
      ${measured2 && a - b > 12 ? `<g class="agh-sp-glints">${flare(id, 230, at(0.19), active2 ? 1.32 : 1)}${flare(id, 166, at(0.73), 0.66)}</g>` : ""}
      ${active2 ? `<path d="${arc(237, a, b)}${arc(158, a, b)}" stroke="currentColor" stroke-width="2"/>` : ""}
    </g>`
  };
}
function spectrum(shares, selected, live2) {
  const prefix = `agh-sp-${++instance}`;
  const measured2 = shares.length > 0;
  const plates = [];
  let start = -90;
  for (let i = 0; i <= shares.length; i++) {
    const end = i === shares.length ? -450 : Math.max(-450, start - shares[i] * 3.6);
    if (start - end > 1e-3) plates.push(sector(prefix, measured2 ? i : 3, start, end, measured2, selected));
    start = end;
  }
  const layer = (key) => plates.map((p) => p[key]).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" width="100%" height="100%" viewBox="0 0 600 540" fill="none" stroke-linejoin="round" style="pointer-events:none">
  <style>
    .agh-sp-plate:hover{opacity:1}
    .agh-sp-plate:hover .agh-sp-light{opacity:.28}
    @media (prefers-reduced-motion:no-preference){
      .agh-sp-plate,.agh-sp-light{transition:opacity .18s ease}
      .agh-sp-beacons{animation:agh-sp-breathe 5s ease-in-out infinite alternate}
      .agh-sp-sweep{transform-box:fill-box;transform-origin:center;animation:agh-sp-orbit 9s linear infinite}
      ${live2 ? ".agh-sp-glints{animation:agh-sp-breathe 2.4s ease-in-out infinite alternate}.agh-sp-plate:nth-child(even) .agh-sp-glints{animation-delay:-2s}" : ""}
    }
    @keyframes agh-sp-breathe{to{opacity:.52}}
    @keyframes agh-sp-orbit{to{transform:rotate(-360deg)}}
  </style>
  <defs>
    ${layer("defs")}
    <filter id="${prefix}-bloom" x="-22%" y="-22%" width="144%" height="144%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="17"/></filter>
    <linearGradient id="${prefix}-reflection" gradientUnits="userSpaceOnUse" x1="-205" y1="-95" x2="205" y2="95">
      <stop stop-color="#fff" stop-opacity=".02"/><stop offset=".125" stop-color="#fff" stop-opacity=".24"/>
      <stop offset=".155" stop-color="#fff" stop-opacity=".07"/><stop offset=".21" stop-color="#fff" stop-opacity="0"/>
      <stop offset=".36" stop-color="var(--sp-wall)" stop-opacity=".25"/><stop offset=".52" stop-color="#fff" stop-opacity=".06"/>
      <stop offset=".65" stop-color="#fff" stop-opacity=".22"/><stop offset=".672" stop-color="#fff" stop-opacity=".05"/>
      <stop offset=".78" stop-color="var(--sp-wall)" stop-opacity=".26"/><stop offset=".98" stop-color="#fff" stop-opacity=".15"/>
    </linearGradient>
    <radialGradient id="${prefix}-well">
      <stop offset=".58" stop-color="var(--sp-well)" stop-opacity=".96"/>
      <stop offset=".86" stop-color="var(--sp-well-mid)" stop-opacity=".87"/>
      <stop offset="1" stop-color="var(--sp-well-edge)" stop-opacity=".67"/>
    </radialGradient>
  </defs>
  <g transform="translate(300 255) scale(1 ${190 / outer})">
    <g stroke="var(--sp-dust)">
      <circle r="269" opacity=".19"/>
      <circle r="243" cy="${depth + 10}" opacity=".19"/>
      <circle r="234" cy="${depth + 10}" stroke-dasharray="2 5" opacity=".32"/>
      <path d="${dust}" stroke-width="1.6" stroke-linecap="round" opacity=".44"/>
      <path d="${satellites}" stroke-width="2.2" stroke-linecap="round" opacity=".48"/>
    </g>
    <g filter="url(#${prefix}-bloom)">${layer("glow")}</g>
    <circle r="${inner}" cy="${depth}" fill="url(#${prefix}-well)"/>
    <g stroke="var(--sp-gauge)" transform="translate(0 ${depth})">
      <circle r="155" opacity=".34"/><circle r="150" stroke-dasharray="1 4.9" stroke-width="2.7" opacity=".38"/>
      <path d="${arc(142, -66, -114)}${arc(142, 14, -14)}${arc(142, 194, 166)}" stroke-width="1.3" opacity=".35"/>
    </g>
    ${layer("caps")}${layer("sides")}${layer("face")}
    <g stroke="var(--sp-scale)">
      <circle r="240" opacity=".31"/>
      <path d="${scale}" opacity=".53"/>
      <path d="${indices}" stroke-width="2.2" opacity=".64"/>
      <path d="${arc(261, -113, -146)}${arc(261, -190, -212)}${arc(261, 76, 41)}${arc(261, -8, -48)}" opacity=".41"/>
      <path class="agh-sp-beacons" d="${marks(360, 0, 60, (a) => `M${point(269, a + 12)}h.1`)}" stroke="var(--sp-beacon)" stroke-width="3.4" stroke-linecap="round"/>
    </g>
    ${live2 ? sweep : ""}
  </g>
</svg>`;
}

// src/experiment-canvas.js
var tabs = {
  runs: ["\u4EFB\u52A1", "\u5B9E\u9A8C\u4EFB\u52A1"],
  stage: ["\u9636\u6BB5", "\u5B9E\u9A8C\u8FDB\u5EA6"],
  automation: ["\u5F00\u53D1", "\u5F00\u53D1\u4E0E\u590D\u6838"],
  baseline: ["\u57FA\u7EBF", "\u57FA\u7EBF\u4E0E\u9A8C\u6536"],
  evidence: ["\u5B9E\u6D4B", "\u6D4B\u91CF\u8BC1\u636E\u4E0E\u4EA4\u4ED8"]
};
function mountExperimentCanvas(root, context, $, { inspectStage, startStage, deliver }) {
  const canvas = mountCanvas(root, context, "\u6DF1\u5EA6\u4F18\u5316");
  const { scene, dock, ops, drawer } = canvas;
  const layout = root.querySelector(".layout");
  const sync = $("progress-status");
  const subtitle = canvas.heading.parentElement.querySelector("p");
  canvas.heading.parentElement.querySelector(".studio-badge").after(sync);
  const placeholder = $("placeholder"), create = $("new-run");
  const tabBar = el(drawer, "div", null, "experiment-tabs");
  tabBar.setAttribute("role", "group");
  tabBar.setAttribute("aria-label", "\u5B9E\u9A8C\u8BE6\u60C5");
  const buttons = {};
  for (const [key, [label3]] of Object.entries(tabs)) {
    const button = action(tabBar, label3, () => inspect(key), "experiment-tab");
    button.dataset.experimentTab = key;
    buttons[key] = button;
  }
  drawer.append(layout);
  let entry, view, tab = "runs";
  function inspect(key, code) {
    if (buttons[key].hidden) return;
    if (key === "stage") inspectStage(code);
    tab = layout.dataset.tab = key;
    for (const [id, button] of Object.entries(buttons)) button.setAttribute("aria-pressed", String(id === key));
    const title2 = key === "automation" ? view.automation : tabs[key][1];
    canvas.open(title2);
  }
  const refresh = $("refresh"), remove = $("delete-run");
  refresh.className = "btn";
  refresh.innerHTML = icon("refresh") + "\u5237\u65B0\u4EFB\u52A1";
  ops.append(refresh);
  action(ops, "\u5B9E\u9A8C\u4EFB\u52A1", () => inspect("runs"), "btn", "history").dataset.open = "runs";
  remove.className = "btn danger";
  ops.append(remove);
  create.className = "btn primary";
  const body = el(scene, "div", null, "investigation");
  const renderDial = mountDial(body, inspect);
  placeholder.className = "specimen glass";
  placeholder.querySelector(".empty-graphic").replaceWith(Object.assign(document.createElement("small"), { textContent: "L3   /   SGLang" }));
  placeholder.dataset.map = "var(--control)";
  body.append(placeholder);
  const card = el(body, "section", null, "specimen glass");
  card.dataset.map = "var(--control)";
  const label2 = el(card, "div", null, "spec-label");
  const model = el(label2, "strong"), mode = el(label2, "span");
  model.translate = false;
  const capture = el(label2, "span", null, "capture-activity");
  const title = el(card, "h2"), copy = el(card, "p", null, "diagnostic");
  const proof = el(card, "div", null, "proof");
  const controls = el(card, "div", null, "spec-controls");
  const report2 = action(controls, "\u67E5\u770B\u9A8C\u6536\u62A5\u544A", () => deliver("report"), "btn", "file");
  const patch = action(controls, "", () => deliver("patch"), "btn primary", "download");
  report2.dataset.delivery = "report";
  patch.dataset.delivery = "patch";
  const review = action(controls, "", () => inspect(view.review), "btn primary");
  const start = action(controls, "", startStage, "btn");
  start.dataset.stageAction = "";
  const logs = action(controls, "", () => {
    inspect("automation");
    if (view.run.automation.logs?.length) $("automation-log").open = true;
  }, "link");
  logs.dataset.open = "automation";
  const details = action(controls, "", () => inspect("stage"), "link");
  details.dataset.open = "stage";
  const nav = el(dock, "nav", null, "sequence glass");
  nav.setAttribute("aria-label", "\u5B9E\u9A8C\u8FDB\u7A0B");
  function renderStages(stages2, status) {
    for (const [i, { code, name, current, complete, skipped }] of stages2.entries()) {
      let row = nav.children[i];
      if (!row) {
        row = action(nav, "", () => inspect("stage", code), "step");
        row.dataset.stage = code;
        el(row, "i");
        el(row, "code", code);
        el(row, "b");
      }
      const state2 = complete ? "\u5B8C\u6210" : current ? status : skipped ? "\u5DF2\u8DF3\u8FC7" : "\u672A\u5F00\u59CB";
      row.className = "step " + (complete ? "done" : current ? "now" : skipped ? "skipped" : "");
      row.setAttribute("aria-current", current ? "step" : "false");
      row.setAttribute("aria-label", `${code} ${name}\uFF0C${state2}`);
      row.title = `${code} ${name} \xB7 ${state2} \xB7 \u67E5\u770B\u9636\u6BB5\u8BE6\u60C5`;
      row.firstChild.innerHTML = complete ? icon("check", 13) : "";
      row.lastChild.textContent = name;
    }
  }
  function renderSummary({ run, stage, badge, status, evidence, problem, automation, submissions, review: target, runtime, start: next, hasReport, patchLabel, hasEvidence }) {
    const agent = run.automation;
    const delivery = run.delivery;
    model.title = run.model;
    model.textContent = run.model?.split("/").filter(Boolean).at(-1) || run.model;
    const policy = agent?.approval === "auto" ? "\u81EA\u52A8\u5BA1\u6279" : "\u9010\u7248\u5BA1\u6279";
    const method = run.task_managed ? "API \u4EFB\u52A1 \xB7 \u53EA\u8BFB" : agent?.mode === "autonomous" ? `${automation} \xB7 ${policy}` : automation || (run.candidate_policy === "research_only" ? "\u81EA\u4E3B\u7814\u7A76" : run.s3?.development ? "\u5019\u9009\u5F00\u53D1" : run.control ? "\u81EA\u52A8\u63A8\u8FDB" : "\u9010\u9636\u6BB5\u786E\u8BA4");
    const gpus = Array.isArray(run.gpus) ? run.gpus.join(", ") : run.gpus;
    mode.textContent = [gpus != null && gpus !== "" && `GPU ${gpus}`, method, submissions].filter(Boolean).join(" / ");
    const activity = stage?.code === "S3" ? captureActivity(run) : "";
    capture.textContent = activity;
    capture.hidden = !activity;
    const closed = run.status === "candidate_closed";
    const result = patchLabel ? runtime ? "\u8FD0\u884C\u65F6\u8865\u4E01\u53EF\u4E0B\u8F7D" : "SGLang \u8865\u4E01\u53EF\u4E0B\u8F7D" : delivery?.status === "awaiting_build" ? "\u62A5\u544A\u5B8C\u6210\uFF0C\u6682\u65E0\u5339\u914D\u8865\u4E01" : delivery?.status === "not_eligible" ? "\u9A8C\u6536\u672A\u901A\u8FC7\uFF0C\u672C\u8F6E\u4E0D\u4EA4\u4ED8" : badge;
    const approval = agent?.attempt ? `\u7B2C ${agent.attempt} \u7248\u8865\u4E01\u5F85\u5BA1\u6279` : "\u8865\u4E01\u5F85\u5BA1\u6279";
    title.replaceChildren();
    if (stage) el(title, "em", stage.code);
    title.append(closed ? result : target === "automation" ? approval : target === "baseline" ? "\u7B49\u5F85\u57FA\u7EBF\u9A8C\u6536" : stage ? `${stage.name} \xB7 ${badge}` : status);
    const commit = delivery?.base_commit;
    const delivered = patchLabel ? [commit && `\u9002\u7528 SGLang \u63D0\u4EA4 ${commit.slice(0, 9)}\u3002`, runtime && "\u5C1A\u672A\u5B8C\u6210\u72EC\u7ACB\u6E90\u7801\u590D\u6D4B\u3002"].filter(Boolean).join("") : delivery?.reason || evidence.s6_quality?.verdict || evidence.s5_performance?.verdict;
    const development = stage?.code === "S3" && !agent && (run.s3?.development?.reason || run.s3?.reason);
    const measuring2 = run.status === "running" && status !== badge;
    const detail = closed ? delivered : target === "baseline" ? "\u6838\u5BF9\u6027\u80FD\u6CE2\u52A8\u4E0E GSM8K \u6D4B\u91CF\u7ED3\u679C\uFF0C\u518D\u51B3\u5B9A\u662F\u5426\u63A5\u53D7\u672C\u8F6E\u57FA\u7EBF\u3002" : run.control === "stopping" ? next?.detail : agent?.detail || development || run.reason || run.task_managed && "\u8BF7\u5728\u300CAPI \u4EFB\u52A1\u300D\u4E2D\u5BA1\u6279\u6216\u53D6\u6D88\u3002" || measuring2 && status || next?.detail;
    copy.title = copy.textContent = problem || detail || status;
    copy.classList.toggle("problem", Boolean(problem));
    renderMeasurements(proof, evidence, hasEvidence, inspect);
    report2.hidden = !hasReport;
    patch.hidden = !patchLabel;
    if (patchLabel) caption(patch, patchLabel, "download");
    review.hidden = !target;
    if (target) caption(review, target === "baseline" ? "\u57FA\u7EBF\u9A8C\u6536" : "\u6838\u5BF9\u8865\u4E01", "arrow");
    start.hidden = !next;
    if (next) {
      start.title = next.detail;
      start.classList.toggle("primary", !target);
      caption(start, next.label, next.url === "/pause" ? "pause" : next.setup ? "adjust" : "play");
    }
    logs.hidden = !automation;
    if (automation) caption(logs, agent.mode === "reuse" ? "\u590D\u6838\u8BB0\u5F55" : "\u5F00\u53D1\u65E5\u5FD7", "code");
    const primary = !(target || next || hasReport || patchLabel);
    details.className = primary ? "btn primary" : "link";
    caption(details, primary && stage ? "\u67E5\u770B\u5F53\u524D\u9636\u6BB5" : "\u5B9E\u9A8C\u8BE6\u60C5", "layers");
  }
  function render(data) {
    const { run, hasEvidence, problem } = data;
    const config = context.settings();
    const agent = run?.automation;
    const automation = run?.task_managed ? "" : agent?.mode === "autonomous" ? "AGH \u81EA\u4E3B\u5F00\u53D1" : agent?.mode === "reuse" ? "\u590D\u7528\u5DF2\u6709\u5019\u9009\uFF08\u5386\u53F2\u5B9E\u9A8C\uFF09" : "";
    const review2 = data.readOnly || run?.task_managed ? null : run?.required_action === "accept_baseline" ? "baseline" : automation && agent.phase === "approval" ? "automation" : null;
    const stage = data.stages?.find((row) => row.current) || run?.status === "candidate_closed" && data.stages?.find((row) => row.code === "S7" && row.complete);
    const prior = view;
    view = { ...data, automation, review: review2, stage };
    buttons.stage.hidden = buttons.baseline.hidden = !run;
    buttons.automation.hidden = !automation;
    buttons.evidence.hidden = !hasEvidence;
    if (canvas.isOpen() && (buttons[tab].hidden || tab === "automation" && prior?.automation !== automation)) {
      inspect(!run ? "runs" : buttons[tab].hidden ? "stage" : tab);
    }
    const target = run ? ops : placeholder;
    if (create.parentElement !== target) target.append(create);
    create.hidden = Boolean(data.archive);
    card.hidden = nav.hidden = !run;
    sync.hidden = !run;
    placeholder.hidden = Boolean(run);
    const host = config.host || (config.configured ? "\u672C\u673A\u73AF\u5883" : "\u670D\u52A1\u5668\u73AF\u5883");
    subtitle.translate = !config.host || !run || Boolean(data.archive);
    if (run) {
      renderSummary(view);
      renderStages(data.stages, data.status);
      renderDial(view);
      canvas.update(
        data.readOnly ? "\u53EA\u8BFB" : problem ? "\u5F85\u6838\u5BF9" : data.badge,
        problem ? "warn" : data.readOnly ? "idle" : data.tone,
        [host, data.archive && `\u5386\u53F2\u7248\u672C ${data.archive.slice(0, 12)}`, run.run_id].filter(Boolean).join(" / ")
      );
    } else {
      if (problem && (config.configured || data.archive)) {
        placeholder.querySelector("h2").textContent = "\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6\u5B9E\u9A8C\u4EFB\u52A1";
        placeholder.querySelector("p").textContent = data.archive ? "\u5386\u53F2\u7248\u672C\u672A\u80FD\u8BFB\u53D6\uFF0C\u8BF7\u5237\u65B0\u4EFB\u52A1\u6216\u8FD4\u56DE\u5F53\u524D\u5DE5\u4F5C\u533A\u3002" : "\u8BF7\u68C0\u67E5\u8FDE\u63A5\u5E76\u5237\u65B0\u4EFB\u52A1\u5217\u8868\uFF0C\u4EE5\u514D\u91CD\u590D\u521B\u5EFA\u5B9E\u9A8C\u3002";
      } else if (data.archive) {
        placeholder.querySelector("h2").textContent = "\u5386\u53F2\u5B9E\u9A8C \xB7 \u53EA\u8BFB";
        placeholder.querySelector("p").textContent = `\u7248\u672C ${data.archive.slice(0, 12)}\u3002\u8BF7\u5728\u5B9E\u9A8C\u4EFB\u52A1\u4E2D\u9009\u62E9\u7248\u672C\u548C\u8BB0\u5F55\u3002`;
      }
      renderDial(view, data.archive ? { tone: "idle", label: "\u5386\u53F2\u7248\u672C\u53EA\u8BFB" } : entry);
      const server = config.host ? `SSH \xB7 ${host} / ${config.configured ? "L3 \u5DF2\u542F\u7528" : "\u7B49\u5F85\u914D\u7F6E"}` : host;
      canvas.update(problem ? "\u8BFB\u53D6\u5931\u8D25" : data.archive ? "\u53EA\u8BFB" : entry.badge, problem ? "warn" : data.archive ? "idle" : entry.tone, server);
    }
  }
  return {
    render,
    inspect,
    start,
    close: canvas.close,
    entry(value) {
      entry = value;
      if (value.action) create.insertAdjacentHTML("afterbegin", icon(value.glyph));
      if (!view?.run) render({ run: null });
    }
  };
}
function caption(button, label2, glyph) {
  button.textContent = label2;
  button.insertAdjacentHTML("afterbegin", icon(glyph));
}
function renderMeasurements(proof, evidence, hasEvidence, inspect) {
  proof.replaceChildren();
  function row(name, value, tab, code, tone2) {
    const button = action(proof, "", () => inspect(tab, code), "proof-row");
    el(button, "span", name);
    const reading = el(button, "b", value, tone2);
    button.insertAdjacentHTML("beforeend", icon("right", 14));
    return reading;
  }
  const perf = evidence.s5_performance, stress = evidence.s5_stress?.arms, quality = evidence.s6_quality;
  const p1 = perf?.metrics?.["P1:tpot_tokw"]?.change_pct;
  const diff = quality?.accuracy?.diff_pp;
  const signed = (n) => (n > 0 ? "+" : "") + n.toFixed(2);
  const tone = (n) => n > 0 ? "positive" : n < 0 ? "negative" : "";
  if (Number.isFinite(p1) || stress || quality) {
    if (Number.isFinite(p1)) row("P1 \xB7 \u6BCF token \u8017\u65F6", signed(p1) + "%", "evidence", null, tone(-p1));
    if (stress) {
      const seconds = (value) => Number.isFinite(value) ? value.toFixed(2) : "\u2014";
      row("P2 \xB7 \u7AEF\u5230\u7AEF\u8017\u65F6", `${seconds(stress.O?.e2e_mean_s)} \u2192 ${seconds(stress.Q?.e2e_mean_s)} s`, "evidence");
    }
    if (quality) row("GSM8K \xB7 \u6B63\u786E\u7387", Number.isFinite(diff) ? signed(diff) + " \u4E2A\u767E\u5206\u70B9" : quality.verdict || "\u2014", "evidence", null, tone(diff));
    else row("GSM8K \xB7 \u6B63\u786E\u7387", perf?.verdict === "\u6027\u80FD\u672A\u901A\u8FC7" ? "\u5DF2\u8DF3\u8FC7" : "\u7B49\u5F85\u9A8C\u6536", "stage", "S6");
  } else {
    const smoke = evidence.s0_smoke?.requests;
    const noise = evidence.baseline_performance?.noise_log_sd;
    const rounds = Object.entries(evidence.baseline_quality?.rounds || {});
    row("S0 \xB7 \u51BB\u7ED3\u534F\u8BAE", Number.isInteger(smoke) ? `${smoke} \u6761\u5192\u70DF` : "GSM8K \xB7 1,319 \u9898", "stage", "S0");
    row("S1 \xB7 \u542F\u52A8\u95F4\u6CE2\u52A8", Number.isFinite(noise) ? (noise * 100).toFixed(3) + "%" : "\u5C1A\u65E0\u6570\u636E", "baseline");
    const correct = rounds.map(([name, round2]) => `${name} ${round2?.correct ?? "\u2014"}`).join(" / ");
    row("GSM8K \xB7 \u6B63\u786E\u9898\u6570", correct || "\u5C1A\u65E0\u6570\u636E", "baseline").translate = !rounds.length;
  }
  const links = el(proof, "div", null, "proof-links");
  action(links, "\u67E5\u770B\u57FA\u7EBF", () => inspect("baseline"), "link", "chart").dataset.open = "baseline";
  if (hasEvidence) action(links, "\u5B9E\u6D4B\u8BC1\u636E", () => inspect("evidence"), "link", "layers").dataset.open = "evidence";
}
function slices(categories) {
  if (!Array.isArray(categories)) return [];
  const parts = [];
  let used = 0;
  for (const row of categories) {
    const pct = row?.pct_gpu;
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) continue;
    if (used + pct > 100.01) return [];
    parts.push({ name: row.name || "\u672A\u5206\u7C7B", measured: Boolean(row.name), pct, mid: used + pct / 2, index: parts.length });
    used += pct;
    if (parts.length === 3) break;
  }
  if (used && 100 - used >= 5e-3) parts.push({ name: "\u5176\u4F59", pct: 100 - used, mid: (100 + used) / 2, index: 3 });
  return parts;
}
function mountDial(body, inspect) {
  const art = el(body, "div", null, "experiment-analysis");
  const dial = el(art, "div", null, "dial");
  dial.dataset.map = "var(--blue)";
  const graphic = el(dial, "div", null, "dial-graphic");
  const hub = action(dial, "", null, "dial-hub");
  const title = el(hub, "small"), value = el(hub, "b"), subtitle = el(hub, "span");
  const leaders = el(art, "div", null, "dial-leaders");
  const legend = el(art, "div", null, "dial-legend");
  const lookup = action(art, "\u67E5\u770B S3 \u70ED\u70B9", () => inspect("stage", "S3"), "link dial-lookup", "target");
  const guide = el(art, "p", "S2 \u91C7\u96C6\u6027\u80FD\u6570\u636E\uFF0CS3 \u5206\u6790\u540E\u663E\u793A GPU \u65F6\u95F4\u5206\u5E03\u3002", "dial-lookup");
  let id, parts = [], sector2 = -1, live2, chart, heading, main;
  function draw() {
    const shares = parts.length ? [0, 0, 0] : [];
    let selected;
    for (const part of parts) {
      if (part.index < 3) shares[part.index] = part.pct;
      part.button.setAttribute("aria-pressed", String(part.index === sector2));
      if (part.index === sector2) selected = part;
    }
    const key = `${shares}:${sector2}:${live2}`;
    if (key !== chart) {
      graphic.innerHTML = spectrum(shares, sector2, live2);
      chart = key;
    }
    title.translate = !selected?.measured;
    title.textContent = selected?.name || heading;
    value.textContent = selected ? selected.pct.toFixed(2) + "%" : main;
    value.style.color = selected ? `var(--sector-${sector2})` : "";
  }
  function choose(i) {
    sector2 = i === sector2 ? -1 : i;
    draw();
  }
  graphic.onclick = (event) => {
    const target = event.target.closest("[data-sector]");
    if (target) choose(Number(target.dataset.sector));
  };
  return function render({ run, evidence, stage, badge, tone, problem }, entry) {
    const screen = evidence?.s3_screening;
    const coverage = evidence?.profiling?.coverage_pct ?? screen?.coverage_pct;
    const next = slices(screen?.categories);
    if (id !== run?.run_id || next.length !== parts.length || next.some((p, i) => p.pct !== parts[i].pct || p.name !== parts[i].name || p.measured !== parts[i].measured)) {
      id = run?.run_id;
      parts = next;
      sector2 = -1;
      legend.replaceChildren();
      legend.style.setProperty("--count", parts.length || 1);
      leaders.innerHTML = leadersFor(parts);
      for (const part of parts) {
        const button = part.button = action(legend, "", () => choose(part.index), "dial-callout");
        button.dataset.hotspot = part.index;
        button.translate = !part.measured;
        button.title = part.name;
        button.style.setProperty("--tint", `var(--sector-${part.index})`);
        button.style.setProperty("--label-y", part.y + "px");
        button.classList.toggle("right", part.mid > 50);
        el(button, "span", part.name);
        el(button, "b", part.pct.toFixed(2) + "%");
      }
    }
    live2 = (run ? tone : entry.tone) === "live" && !problem;
    const count = screen?.kernel_count;
    heading = screen ? parts.length ? "GPU \u65F6\u95F4\u5206\u5E03" : "S3 \u70ED\u70B9\u5206\u6790" : run ? badge : "\u6DF1\u5EA6\u4F18\u5316";
    main = screen ? Number.isInteger(count) ? `${count} \u4E2A\u70ED\u70B9` : "\u67E5\u770B\u70ED\u70B9" : run ? stage ? `${stage.code} \xB7 ${stage.name}` : badge : "\u7B49\u5F85\u5B9E\u9A8C";
    subtitle.textContent = Number.isFinite(coverage) ? `\u5F52\u56E0\u8986\u76D6\u7387 ${coverage.toFixed(2)}%` : parts.length ? "\u9009\u62E9\u533A\u6BB5\u67E5\u770B\u5360\u6BD4" : "\u5C1A\u65E0\u70ED\u70B9\u6570\u636E";
    hub.disabled = !run && !entry.action;
    hub.onclick = run ? () => inspect("stage", screen ? "S3" : stage?.code) : entry.action;
    hub.title = run ? screen ? "\u67E5\u770B S3 \u70ED\u70B9" : "\u67E5\u770B\u9636\u6BB5\u8BE6\u60C5" : entry.label;
    lookup.hidden = !screen;
    guide.hidden = Boolean(screen);
    draw();
  };
}
function leadersFor(parts) {
  if (!parts.length) return "";
  const left = parts.filter((p) => p.mid <= 50).length;
  let lines = "";
  parts.forEach((part, i) => {
    const right = i >= left;
    const count = right ? parts.length - left : left;
    const index = right ? parts.length - 1 - i : i;
    const angle = part.mid * Math.PI / 50;
    const x = Math.round(478 - 231 * Math.sin(angle)), y = Math.round(255 - 190 * Math.cos(angle));
    const top = right ? 84 : 123;
    part.y = count === 1 ? Math.max(85, Math.min(y, 405)) : top + Math.round(index * 274 / (count - 1));
    const color = `var(--sector-${part.index})`;
    lines += `<path d="M${right ? 770 : 164} ${part.y}H${right ? 735 : 216}L${x} ${y}" stroke="${color}"/><circle cx="${x}" cy="${y}" r="4" fill="${color}"/>`;
  });
  return `<svg viewBox="0 0 900 540" fill="none" aria-hidden="true">${lines}</svg>`;
}

// src/history-pages.js
function historyPages(request, field, key, live2) {
  let pages = [];
  async function load(path, current, append = false) {
    const next = append ? pages.slice() : [];
    let offset = next.reduce((count, page) => count + page.items.length, 0);
    let shifted = false;
    do {
      const cached = pages[next.length];
      let page = cached;
      if (!cached || !offset || shifted || !live2 || cached.items.some(live2)) {
        const suffix = offset ? `${path.includes("?") ? "&" : "?"}offset=${offset}` : "";
        const data = await request(path + suffix);
        if (!current()) return;
        const items = data[field];
        if (!Array.isArray(items) || data.hasMore && !items.length) throw Error("\u5386\u53F2\u5217\u8868\u683C\u5F0F\u65E0\u6548\u3002");
        if (cached && (items.length !== cached.items.length || items.some((item, i) => item[key] !== cached.items[i][key]))) shifted = true;
        page = { items, hasMore: Boolean(data.hasMore) };
      }
      next.push(page);
      offset += page.items.length;
    } while (next.at(-1).hasMore && next.length < pages.length);
    pages = next;
    if (pages.length === 1) return { items: pages[0].items.slice(), hasMore: pages[0].hasMore };
    const records = /* @__PURE__ */ new Map();
    for (const page of pages) {
      for (const item of page.items) if (!records.has(item[key])) records.set(item[key], item);
    }
    return { items: [...records.values()], hasMore: pages.at(-1).hasMore };
  }
  return { load, reset() {
    pages = [];
  } };
}

// src/console.js
var api = "/v1/paa/runs";
function mountConsole(root, context) {
  const { request: send, signal, notice, isVisible, settings, reloadExperiments } = context;
  const $ = (id) => root.querySelector("#" + id);
  const canvas = context.canvas ? mountExperimentCanvas(root, context, $, { inspectStage, startStage, deliver }) : null;
  const renderEntry = mountExperimentEntry(root, context, () => openCreate(), (value) => {
    if (!archive) canvas?.entry(value);
  });
  const stageNames = ["\u51BB\u7ED3\u4E0E\u5192\u70DF", "\u57FA\u7EBF\u6D4B\u91CF", "\u6027\u80FD\u5206\u6790", "\u5019\u9009\u7B5B\u9009", "\u8865\u4E01\u5F00\u53D1", "\u6027\u80FD\u5BF9\u6BD4", "\u8D28\u91CF\u9A8C\u6536", "\u5F15\u64CE\u4EA4\u4ED8"];
  const statusNames = {
    pausing: "\u6B63\u5728\u6682\u505C\uFF0C\u7B49\u5F85\u672C\u6B21\u6D4B\u91CF\u7ED3\u675F",
    paused: "\u5DF2\u6682\u505C",
    pending: "\u5F85\u6267\u884C",
    queued: "\u5DF2\u6392\u961F",
    running: "\u8FD0\u884C\u4E2D",
    needs_human: "\u5F85\u786E\u8BA4",
    stopped: "\u5DF2\u505C\u6B62",
    failed: "\u6267\u884C\u5931\u8D25",
    interrupted: "\u5DF2\u4E2D\u65AD",
    candidate_closed: "\u5019\u9009\u5DF2\u7ED3\u675F"
  };
  const actionNames = {
    confirm_s0_protocol: "\u5F85\u786E\u8BA4 S0 \u65B9\u6848",
    review_s0_smoke: "\u5F85\u6838\u5BF9\u5192\u70DF\u7ED3\u679C",
    accept_baseline: "\u5F85\u57FA\u7EBF\u9A8C\u6536",
    finalize_baseline_review: "\u5F85\u767B\u8BB0\u9A8C\u6536",
    reconfigure_baseline: "\u5F85\u91CD\u65B0\u914D\u7F6E",
    choose_candidate: "\u5F85\u9009\u5019\u9009",
    review_s2_evidence: "\u5F85\u6838\u5BF9 S2 \u4EA7\u7269",
    review_s3_candidates: "\u5F85\u590D\u6838 S3 \u5019\u9009",
    register_s3: "\u5F85\u786E\u8BA4\u5E76\u767B\u8BB0 S3",
    register_s5: "\u5F85\u767B\u8BB0 S5",
    verify_s5_mechanism: "\u6D4B\u91CF\u5B8C\u6210 \xB7 \u5F85\u673A\u5236\u6838\u5BF9",
    review_s5_interruption: "\u5F85\u6838\u5BF9 S5 \u4E2D\u65AD\u72B6\u6001",
    review_api_s5: "\u5F85\u4EBA\u5DE5\u6838\u5BF9 S5 \u673A\u5236"
  };
  const decisionNames = { continue: "\u63A5\u53D7\u57FA\u7EBF", stop: "\u505C\u6B62\u672C\u8F6E", reconfigure: "\u91CD\u65B0\u914D\u7F6E" };
  const errors2 = {
    baseline_changed: "\u62A5\u544A\u5DF2\u7ECF\u53D8\u5316\uFF0C\u8BF7\u5237\u65B0\u5E76\u91CD\u65B0\u6838\u5BF9\u518D\u63D0\u4EA4\u3002",
    measurements_incomplete: "\u6027\u80FD\u548C\u8D28\u91CF\u6D4B\u91CF\u90FD\u5B8C\u6210\u540E\u624D\u53EF\u9A8C\u6536\u3002",
    measurement_active: "S1 \u6D4B\u91CF\u4ECD\u5728\u8FDB\u884C\u3002",
    existing_s1_evidence: "\u5DF2\u6709 S1 \u6D4B\u91CF\u8BB0\u5F55\uFF0C\u8BF7\u5148\u6838\u5BF9\u670D\u52A1\u5668\u4E0A\u7684\u4EFB\u52A1\u3002",
    baseline_gate_failed: "\u8FD9\u4EFD\u57FA\u7EBF\u672A\u901A\u8FC7\u6D4B\u91CF\u95E8\u69DB\u3002",
    review_already_recorded: "\u8FD9\u6761\u4EFB\u52A1\u5DF2\u6709\u4E00\u4EFD\u9A8C\u6536\u51B3\u5B9A\u3002",
    s0_incomplete: "\u8BF7\u5148\u5B8C\u6210 S0\u3002",
    s1_not_accepted: "\u8BF7\u5148\u9A8C\u6536\u5E76\u767B\u8BB0 S1 \u57FA\u7EBF\u3002",
    existing_s2_evidence: "\u5DF2\u6709 S2 \u4EA7\u7269\u6216\u5F85\u5904\u7406\u7684\u542F\u52A8\u786E\u8BA4\uFF0C\u8BF7\u5148\u6838\u5BF9\u3002",
    frozen_s2_inputs_changed: "S2 \u7684\u51BB\u7ED3\u914D\u7F6E\u6216\u5DE5\u4F5C\u8D1F\u8F7D\u5DF2\u53D8\u5316\u3002",
    invalid_s2_capture_window: "S2 \u91C7\u96C6\u7A97\u53E3\u8D85\u51FA\u51BB\u7ED3\u8D1F\u8F7D\u8303\u56F4\u3002",
    s4_not_completed: "\u8BF7\u5148\u901A\u8FC7\u5E76\u767B\u8BB0 S4\u3002",
    existing_s5_evidence: "\u5DF2\u6709 S5 \u5DE5\u4F5C\u8FDB\u7A0B\u6216\u8BC1\u636E\uFF0C\u8BF7\u5148\u6838\u5BF9\u3002",
    s5_mechanism_incomplete: "S5 \u673A\u5236\u8FFD\u8E2A\u6750\u6599\u672A\u9F50\u3002",
    s5_mechanism_changed: "\u673A\u5236\u8FFD\u8E2A\u4E0E\u751F\u6210\u6458\u8981\u65F6\u7684\u6570\u636E\u4E0D\u4E00\u81F4\u3002",
    s5_review_already_recorded: "\u5DF2\u6709\u4E00\u4EFD\u673A\u5236\u6838\u5BF9\u51B3\u5B9A\uFF0C\u8BF7\u5148\u68C0\u67E5\u3002",
    s5_review_rejected: "PAA \u62D2\u7EDD\u767B\u8BB0 S5\uFF0C\u8BF7\u68C0\u67E5\u9A8C\u6536\u8BC1\u636E\u3002",
    s5_run_busy: "S5 \u6B63\u5728\u6267\u884C\uFF0C\u8BF7\u7B49\u5F53\u524D\u64CD\u4F5C\u7ED3\u675F\u3002",
    s5_not_passed: "S5 \u6027\u80FD\u9A8C\u6536\u901A\u8FC7\u540E\u624D\u53EF\u542F\u52A8 S6\u3002",
    existing_s6_evidence: "\u5DF2\u6709 S6 \u5DE5\u4F5C\u8FDB\u7A0B\u6216\u8BC1\u636E\uFF0C\u8BF7\u5148\u6838\u5BF9\u3002",
    s7_no_candidate: "\u5F53\u524D\u6CA1\u6709\u53EF\u751F\u6210\u62A5\u544A\u7684\u5019\u9009\u3002",
    s7_awaiting_validation: "\u8BF7\u5148\u5B8C\u6210\u6027\u80FD\u548C\u8D28\u91CF\u5224\u5B9A\u3002",
    s7_existing_report: "\u5DF2\u6709\u4E0D\u540C\u7684 S7 \u62A5\u544A\uFF0C\u8BF7\u5148\u6838\u5BF9\u3002",
    s7_report_rejected: "PAA \u62D2\u7EDD\u767B\u8BB0 S7\uFF0C\u8BF7\u68C0\u67E5\u62A5\u544A\u8BC1\u636E\u3002",
    s7_run_busy: "\u5F53\u524D\u4EFB\u52A1\u6B63\u5728\u6267\u884C\uFF0C\u8BF7\u7A0D\u540E\u751F\u6210\u62A5\u544A\u3002",
    s2_not_completed: "\u8BF7\u5148\u5B8C\u6210 S2 \u6027\u80FD\u91C7\u96C6\u548C\u767B\u8BB0\u3002",
    frozen_s3_inputs_changed: "S2 \u4EA7\u7269\u6216\u51BB\u7ED3\u914D\u7F6E\u4E0E\u767B\u8BB0\u65F6\u4E0D\u4E00\u81F4\u3002",
    s2_coverage_failed: "S2 \u8986\u76D6\u7387\u672A\u901A\u8FC7\uFF0C\u4E0D\u80FD\u5F00\u59CB\u7B5B\u9009\u3002",
    existing_s3_screening: "\u5DF2\u6709 S3 \u7B5B\u9009\u6587\u4EF6\uFF0C\u8BF7\u6838\u5BF9\u3002",
    s3_run_busy: "\u4EFB\u52A1\u6B63\u5728\u5904\u7406\u5176\u4ED6\u9636\u6BB5\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5\u3002",
    s3_review_incomplete: "\u8BF7\u5148\u8865\u9F50\u5019\u9009\u7ED3\u8BBA\u548C\u7B5B\u9009\u4F9D\u636E\u3002",
    s3_review_rejected: "S3 \u7B5B\u9009\u8BC1\u636E\u672A\u901A\u8FC7 PAA \u6821\u9A8C\uFF0C\u8BF7\u91CD\u65B0\u6838\u5BF9\u3002",
    s3_not_completed: "\u8BF7\u5148\u5B8C\u6210 S3 \u7B5B\u9009\u548C\u767B\u8BB0\u3002",
    s4_candidate_not_eligible: "\u5F53\u524D\u51BB\u7ED3\u914D\u7F6E\u6216 S3 \u7ED3\u8BBA\u672A\u652F\u6301\u8BE5\u5019\u9009\u3002",
    existing_s4_evidence: "\u5DF2\u6709 S4 \u4EFB\u52A1\u6216\u4EA7\u7269\uFF0C\u8BF7\u5148\u6838\u5BF9\u3002"
  };
  const state2 = { runs: [], id: null, run: null, report: null, selectionVersion: 0, createKey: null };
  let archive = "", listGeneration = 0;
  const pages = historyPages(snapshot, "runs", "run_id");
  const versions = $("run-release"), more = $("run-more"), historyButton = $("run-history"), historyNote = $("run-history-note");
  $("run-versions").hidden = !settings().managed;
  function readOnlyReason() {
    if (archive) return "\u5386\u53F2\u7248\u672C\u53EA\u8BFB \xB7 " + (versions.selectedOptions[0]?.dataset.reason || "\u672A\u9A8C\u8BC1\u4E0E\u5F53\u524D\u6267\u884C\u73AF\u5883\u517C\u5BB9\uFF0C\u4E0D\u80FD\u7EED\u8DD1\u6216\u5BA1\u6279\u3002");
    if (settings().managed && !settings().configured) return "\u5F53\u524D L3 \u5DE5\u4F5C\u533A\u5C1A\u672A\u9A8C\u8BC1\uFF0C\u4EC5\u53EF\u67E5\u770B\u3002\u8BF7\u5728\u670D\u52A1\u5668\u73AF\u5883\u91CD\u65B0\u68C0\u6D4B\u5E76\u521D\u59CB\u5316\u3002";
    return "";
  }
  function showEntry() {
    renderEntry(archive);
  }
  let progressTimer, watcher = 0, fresh = false, syncing = false, lastSync = "", pendingList;
  let runtimeFailed = false;
  let stages2 = [], deleting = false, progressError = "", reportError = "";
  const renderCaptures = mountCaptureHistory($("stage-captures"));
  const automation = mountAutomation($, { ...context, request }, post, (id) => {
    if (isVisible() && !signal.aborted && state2.id === id) {
      fresh = false;
      renderRun(state2.run);
      void sync();
    }
  });
  function developmentInfo(run) {
    const dev = run.s3?.development;
    if (!dev) return null;
    if (run.automation?.mode === "autonomous" && run.candidate_policy === "research_only") return null;
    const steps2 = {
      analysis: "\u5206\u6790\u70ED\u70B9\u4E0E\u6E90\u7801",
      lookup: "\u67E5\u9605\u516C\u5F00\u77E5\u8BC6\u5E93",
      port: "\u79FB\u690D\u5019\u9009\u4EE3\u7801",
      idea: "\u53C2\u8003\u5DF2\u6709\u601D\u8DEF\u5F00\u53D1",
      capture_check: "\u6838\u5BF9\u8865\u91C7\u6761\u4EF6",
      capture: "\u5728\u672C\u8F6E GPU \u4E0A\u8865\u91C7\u6570\u636E",
      capture_analysis: "\u5206\u6790\u8865\u91C7\u7ED3\u679C",
      coding: "\u7F16\u5199\u8865\u4E01\u548C\u6D4B\u8BD5",
      check: "\u68C0\u67E5\u5019\u9009\u6587\u4EF6",
      repair: "\u4FEE\u590D\u5019\u9009\u4EE3\u7801",
      review: "\u590D\u6838\u5019\u9009\u65B9\u6848",
      ready: "\u5019\u9009\u5DF2\u5C31\u7EEA",
      hold: "\u7B49\u5F85\u5904\u7406"
    };
    const statuses2 = { running: "\u5F00\u53D1\u4E2D", held: "\u5F85\u5904\u7406", failed: "\u5F00\u53D1\u5931\u8D25", ready: "\u5019\u9009\u5DF2\u5C31\u7EEA", paused: "\u5DF2\u6682\u505C" };
    const active2 = run.next_stage === "S3" && !["resume", "stopping"].includes(run.control) && (run.status === "running" || run.status === "needs_human" && run.control === "pause");
    const status = run.status === "paused" && run.next_stage === "S3" ? "paused" : dev.status === "running" && !active2 ? "inactive" : dev.status;
    const step = steps2[dev.step] || "\u5019\u9009\u5F00\u53D1";
    const version = Number.isInteger(dev.attempt) && dev.attempt > 0 && dev.step !== "hold" ? ` \xB7 \u7B2C ${dev.attempt} \u7248` : "";
    return { step: step + version, label: statuses2[status], status, dev };
  }
  function s3Submissions(run) {
    if (run.automation?.mode === "autonomous") return submissionLabel(run.automation.attempt, run.automation.attempts);
    const dev = run.s3?.development;
    if (!Number.isInteger(dev?.attempt) || dev.attempt < 0) return "";
    if (dev.step === "coding" || dev.step === "repair") return dev.attempt ? submissionLabel(dev.attempt - 1, dev.max_attempts) : "";
    return ["check", "review", "ready", "hold"].includes(dev.step) ? submissionLabel(dev.attempt, dev.max_attempts) : "";
  }
  function runtimePatch(run) {
    return run?.delivery?.kind === "runtime_patch" || /^DEV_/.test(run?.delivery?.candidate || run?.candidate || "");
  }
  function stageTitle(run, code) {
    if (code === "S7" && runtimePatch(run)) return "\u8865\u4E01\u4EA4\u4ED8";
    if (code === "S3" && run.candidate_policy === "research_only") return "AI \u81EA\u4E3B\u7814\u7A76";
    if (code === "S4" && (run.candidate_policy === "research_only" || run.s3?.development)) return "\u8865\u4E01\u9A8C\u8BC1";
    return stageNames[Number(code.slice(1))];
  }
  function labelFor(run) {
    if (run.control === "stopping") return "\u6B63\u5728\u6682\u505C";
    if (run.automation?.mode === "autonomous" && run.next_stage === "S3") {
      return "AGH \xB7 " + automationLabel(run.automation);
    }
    if (run.next_stage === "S3") {
      const dev = developmentInfo(run);
      if (dev?.status === "running") return "S3 \xB7 " + dev.step;
      if (dev?.label) return "S3 \xB7 " + dev.label;
      if (run.s3?.blocked && run.control === "resume" && !dev && run.status !== "paused") return "S3 \u53EF\u63A5\u7EED\u5F00\u53D1";
    }
    if (run.s3?.blocked && !run.s3.development && run.status === "needs_human") {
      return run.candidate_policy === "research_only" ? "S3 \u7B49\u5F85 AI \u5F00\u53D1" : "S3 \u6682\u65E0\u9002\u914D\u8865\u4E01";
    }
    if (run.control === "resume") return run.status === "paused" ? "\u5DF2\u6682\u505C" : "\u81EA\u52A8\u63A8\u8FDB\u5DF2\u505C\u6B62";
    if (run.delivery?.status === "patch_ready") return runtimePatch(run) ? "\u8FD0\u884C\u65F6\u8865\u4E01\u53EF\u4E0B\u8F7D" : "\u62A5\u544A\u5B8C\u6210 \xB7 \u8865\u4E01\u53EF\u4E0B\u8F7D";
    if (run.delivery?.status === "awaiting_build") return "\u62A5\u544A\u5B8C\u6210 \xB7 \u6682\u65E0\u5339\u914D\u8865\u4E01";
    if (run.delivery?.status === "not_eligible") return "\u5931\u8D25\u62A5\u544A\u5DF2\u767B\u8BB0";
    if (run.next_stage === "S6" && run.status === "running" && run.s6?.planned_sessions) {
      if (run.s6.worker_step === "probes") return "\u957F\u4E0A\u4E0B\u6587\u63A2\u9488\u8FD0\u884C\u4E2D";
      if (run.s6.worker_step === "register") return "\u6B63\u5728\u767B\u8BB0\u8D28\u91CF\u7ED3\u679C";
      if (run.s6.completed_sessions >= run.s6.planned_sessions) return "\u6B63\u5728\u6C47\u603B\u7B54\u9898\u7ED3\u679C";
      return qualityRoundLabel(run, run.s6) || "\u51C6\u5907\u8D28\u91CF\u9A8C\u6536";
    }
    if (run.next_stage === "S5" && run.status === "running" && run.s5) {
      if (run.s5.worker_step === "mechanism") return "\u673A\u5236\u6838\u5BF9\u4E2D";
      const { completed_sessions: completed, planned_sessions: total, current_session: current } = run.s5;
      if (total) {
        if (completed >= total) return `\u5DF2\u5B8C\u6210 ${completed}/${total} \u6B21 \xB7 \u6B63\u5728\u6C47\u603B\u7ED3\u679C`;
        if (current && /^[OQ]\d+$/.test(current)) {
          const version = current.startsWith("O") ? "\u539F\u7248" : "\u8865\u4E01\u7248";
          return `\u7B2C ${completed + 1}/${total} \u6B21\u6D4B\u8BD5\u4E2D\uFF08${version}\uFF09\xB7 \u5DF2\u5B8C\u6210 ${completed} \u6B21`;
        }
        return `\u6027\u80FD\u6D4B\u8BD5\u51C6\u5907\u4E2D \xB7 \u5DF2\u5B8C\u6210 ${completed}/${total} \u6B21`;
      }
    }
    return actionNames[run.required_action] || statusNames[run.status] || run.status;
  }
  function endpoint(runId, suffix = "") {
    return api + "/" + encodeURIComponent(runId) + suffix;
  }
  async function request(path, options, query) {
    signal.throwIfAborted();
    if (archive && (path.startsWith(api) || path.startsWith("/agent/"))) {
      if (options) throw Error("\u5386\u53F2\u7248\u672C\u53EA\u8BFB\u3002");
      path = `/history/${archive}${path}`;
    }
    try {
      const result = await send(path, options, query);
      signal.throwIfAborted();
      return result;
    } catch (error) {
      if (Object.hasOwn(errors2, error.message)) error.message = errors2[error.message];
      throw error;
    }
  }
  function snapshot(path) {
    return request(path, void 0, readSnapshot);
  }
  async function readSnapshot(services, path, revision) {
    let timer;
    try {
      return await Promise.race([read(services, path, revision), new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("\u8BFB\u53D6\u8D85\u65F6")), 3e4);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }
  function post(path, body, key) {
    return request(path, { method: "POST", body, ...key ? { key } : {} });
  }
  function element5(tag, text2) {
    const node = document.createElement(tag);
    node.textContent = text2;
    return node;
  }
  function rawElement(tag, text2) {
    const node = element5(tag, text2);
    node.translate = false;
    return node;
  }
  function runPolicy(run) {
    const method = run.candidate_policy === "research_only" ? "\u81EA\u4E3B\u7814\u7A76" : run.automation?.mode === "reuse" ? "\u590D\u7528\u5DF2\u6709\u5019\u9009\uFF08\u5386\u53F2\u5B9E\u9A8C\uFF09" : "";
    return [run.task_managed && "API \u4EFB\u52A1", method, captureSummary(run)].filter(Boolean).join(" \xB7 ");
  }
  function renderRuns() {
    $("runs").replaceChildren(...state2.runs.map((run) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "run-button";
      button.dataset.runId = run.run_id;
      button.setAttribute("aria-current", String(state2.id === run.run_id));
      button.append(rawElement("strong", run.model), element5("span", labelFor(run)), rawElement("small", run.run_id));
      const policy = runPolicy(run);
      if (policy) button.append(element5("small", policy));
      return button;
    }));
    $("runs-empty").hidden = state2.runs.length > 0;
    $("runs-empty").textContent = archive ? "\u6B64\u7248\u672C\u6CA1\u6709\u53EF\u67E5\u770B\u7684\u5B9E\u9A8C\u3002" : "\u8FD8\u6CA1\u6709\u5B9E\u9A8C\u4EFB\u52A1\u3002";
    if (canvas) return;
    const destination = state2.runs.length ? root.querySelector(".sidebar-heading") : $("placeholder");
    if ($("new-run").parentElement !== destination) destination.append($("new-run"));
  }
  function pausedRound(info, total) {
    const minutes = info.round_elapsed_minutes;
    if (!Number.isInteger(minutes) || !info.current_round || !total) return "";
    const elapsed = minutes ? ` ${minutes} \u5206\u949F` : "\u4E0D\u5230 1 \u5206\u949F";
    return `\u7B2C ${info.current_round}/${total} \u8F6E\u5DF2\u6682\u505C \xB7 \u7D2F\u8BA1\u8FD0\u884C${elapsed}`;
  }
  function baselineRoundLabel(run, info) {
    const finished = info.rounds_completed;
    if (run.next_stage === "S1" && run.status === "paused") {
      const round2 = pausedRound(info, 4);
      if (round2) return `\u539F\u7248\u6027\u80FD\u6D4B\u8BD5 \xB7 ${round2}`;
    }
    if (run.next_stage === "S1" && run.status === "running" && finished < 4 && !info.performance_ready) {
      if (info.current_round === finished + 1 && Number.isInteger(info.round_elapsed_minutes)) {
        const time = info.round_elapsed_minutes ? `\u5DF2\u8FD0\u884C ${info.round_elapsed_minutes} \u5206\u949F` : "\u5DF2\u8FD0\u884C\u4E0D\u5230 1 \u5206\u949F";
        return `\u539F\u7248\u6027\u80FD\u6D4B\u8BD5 \xB7 \u7B2C ${info.current_round}/4 \u8F6E\u6D4B\u8BD5\u4E2D \xB7 ${time}`;
      }
      return `\u539F\u7248\u6027\u80FD\u6D4B\u8BD5 \xB7 \u51C6\u5907\u7B2C ${finished + 1}/4 \u8F6E`;
    }
    return finished == null ? "\u539F\u7248\u6027\u80FD\u6D4B\u8BD5" : `\u539F\u7248\u6027\u80FD\u6D4B\u8BD5 \xB7 \u5DF2\u5B8C\u6210 ${finished}/4 \u8F6E`;
  }
  function comparisonRoundLabel(run, info) {
    const { planned_sessions: total, completed_sessions: count, current_session: current } = info;
    if (run.next_stage === "S5" && run.status === "paused") return pausedRound(info, total);
    if (run.next_stage !== "S5" || run.status !== "running" || info.worker_step !== "ab" || !(count < total)) return "";
    if (!/^[OQ]\d+$/.test(current)) return `\u51C6\u5907\u7B2C ${count + 1}/${total} \u8F6E`;
    const version = current.startsWith("O") ? "\u539F\u7248" : "\u8865\u4E01\u7248";
    const minutes = info.round_elapsed_minutes;
    const time = Number.isInteger(minutes) ? minutes ? ` \xB7 \u5DF2\u8FD0\u884C ${minutes} \u5206\u949F` : " \xB7 \u5DF2\u8FD0\u884C\u4E0D\u5230 1 \u5206\u949F" : "";
    return `\u7B2C ${count + 1}/${total} \u8F6E\u6D4B\u8BD5\u4E2D\uFF08${version}\uFF09${time}`;
  }
  function qualityRoundLabel(run, info) {
    const {
      planned_sessions: total,
      completed_sessions: count,
      current_session: session,
      current_round: number,
      round_elapsed_minutes: minutes
    } = info;
    if (run.next_stage === "S6" && run.status === "paused") return pausedRound(info, total);
    if (run.next_stage !== "S6" || run.status !== "running" || info.worker_step !== "quality" || !(count < total)) return "";
    if (!/^q[OQ]\d+$/.test(session) || number !== count + 1 || !Number.isInteger(minutes)) return `\u51C6\u5907\u7B2C ${count + 1}/${total} \u8F6E\u7B54\u9898`;
    const version = session.startsWith("qO") ? "\u539F\u7248" : "\u8865\u4E01\u7248";
    const time = minutes ? `\u5DF2\u8FD0\u884C ${minutes} \u5206\u949F` : "\u5DF2\u8FD0\u884C\u4E0D\u5230 1 \u5206\u949F";
    return `\u7B2C ${number}/${total} \u8F6E\u7B54\u9898\u4E2D\uFF08${version}\uFF09\xB7 ${time}`;
  }
  function screeningReferences(summary) {
    const items = summary.supplemental?.network;
    return Array.isArray(items) ? items : null;
  }
  function stageSteps(run, code, evidence) {
    const info = run[code.toLowerCase()] || {};
    const files2 = info.evidence || {};
    const registered = run.completed_stages.includes(code);
    const count = info.completed_sessions || 0;
    const total = info.planned_sessions;
    const rounds = total ? ` \xB7 ${count}/${total} \u8F6E` : "";
    const smoke = evidence.s0_smoke;
    const screen = evidence.s3_screening;
    const perf = evidence.s5_performance;
    const step = info.worker_step;
    const review = ["review_api_s5", "register_s5"].includes(info.required_action);
    switch (code) {
      case "S0":
        return [
          ["\u9009\u62E9\u6D4B\u8BD5\u96C6", files2.benchmark_selected],
          ["\u56FA\u5B9A\u6A21\u578B\u548C\u6D4B\u8BD5\u914D\u7F6E", files2.inputs_frozen],
          [Number.isInteger(smoke?.requests) ? `\u5192\u70DF\u6D4B\u8BD5 \xB7 ${smoke.requests} \u6761\u8BF7\u6C42` : "\u53D1\u9001\u8BF7\u6C42\uFF0C\u68C0\u67E5\u6A21\u578B\u80FD\u5426\u6B63\u5E38\u56DE\u590D", files2.smoke_recorded],
          // 排队时先显示真正的等待原因。
          ...step === "wait_for_9b_s7" ? [[run.status === "interrupted" ? "\u6392\u961F\u8FDB\u7A0B\u5DF2\u505C\u6B62" : "\u7B49\u5F85 9B \u5B8C\u6210 S7 \u9A8C\u6536", false]] : [],
          ["\u590D\u6838\u5192\u70DF\u7ED3\u679C", registered]
        ];
      case "S1":
        return [
          [baselineRoundLabel(run, info), info.performance_ready || info.rounds_completed === 4],
          ["\u6D4B\u539F\u7248\u7B54\u9898\u6B63\u786E\u7387", info.quality_ready],
          ["\u6838\u5BF9\u6027\u80FD\u6CE2\u52A8\u548C\u6B63\u786E\u7387", info.review_decision === "continue"],
          ["\u767B\u8BB0\u57FA\u7EBF\u7ED3\u679C", registered]
        ];
      case "S2":
        return [
          ["\u8BB0\u5F55 GPU \u5404\u9879\u64CD\u4F5C\u7684\u8017\u65F6", files2.trace_recorded],
          ["\u8BB0\u5F55\u6BCF\u6279\u8BF7\u6C42\u7684\u6267\u884C\u60C5\u51B5", files2.batch_log_recorded],
          ["\u627E\u51FA\u6700\u8017\u65F6\u7684\u64CD\u4F5C", files2.profile_ready],
          ["\u767B\u8BB0\u5206\u6790\u7ED3\u679C", registered]
        ];
      case "S3": {
        const dev = developmentInfo(run);
        const summary = screen || info;
        return [
          [
            Number.isInteger(summary.kernel_count) ? `\u7B5B\u67E5 ${summary.kernel_count} \u4E2A\u70ED\u70B9` : "\u7B5B\u67E5\u8017\u65F6\u70ED\u70B9",
            info.screening_ready,
            null,
            screeningReferences(summary)
          ],
          ...dev ? [[`AI \xB7 ${dev.step}`, dev.status === "ready", dev]] : [],
          [info.blocked && !dev && !run.automation && info.reason ? info.reason : "\u590D\u6838\u53EF\u7528\u7684\u4F18\u5316\u65B9\u6848", info.required_action === "register_s3"],
          ["\u767B\u8BB0\u5019\u9009\u65B9\u6848", registered]
        ];
      }
      case "S4":
        return [
          ["\u51C6\u5907\u8865\u4E01\u548C\u6D4B\u8BD5\u73AF\u5883", ["micro", "smoke", "register"].includes(step)],
          ["\u5355\u72EC\u6D4B\u4F18\u5316\u524D\u540E\u7684\u7B97\u5B50\u901F\u5EA6", ["smoke", "register"].includes(step)],
          ["\u52A0\u8F7D\u8865\u4E01\uFF0C\u68C0\u67E5\u63A8\u7406\u548C\u5B9E\u9645\u547D\u4E2D\u60C5\u51B5", step === "register"],
          ["\u767B\u8BB0\u8865\u4E01\u548C\u6D4B\u8BD5\u7ED3\u679C", registered]
        ];
      case "S5":
        return [
          ["\u56FA\u5B9A\u5BF9\u6BD4\u65B9\u6848", total > 0],
          [comparisonRoundLabel(run, info) || "\u4EA4\u66FF\u6D4B\u8BD5\u539F\u7248\u548C\u8865\u4E01\u7248" + rounds, total > 0 && count >= total],
          [perf?.verdict || "\u6C47\u603B\u6307\u6807\uFF0C\u5224\u65AD\u6027\u80FD\u662F\u5426\u8FBE\u6807", !!perf || step === "mechanism"],
          ["\u6838\u5BF9\u52A0\u901F\u662F\u5426\u6765\u81EA\u8865\u4E01", !!evidence.s5_mechanism || review],
          ["\u767B\u8BB0\u6027\u80FD\u7ED3\u8BBA", registered]
        ];
      case "S6":
        return [
          ["\u56FA\u5B9A\u9A8C\u6536\u9898\u76EE", total > 0 || step === "quality"],
          [qualityRoundLabel(run, info) || "\u5BF9\u6BD4\u4E24\u7248\u7B54\u9898\u6B63\u786E\u7387" + rounds, total > 0 && count >= total],
          ["\u68C0\u67E5\u957F\u6587\u672C\u63A8\u7406", step === "register"],
          [evidence.s6_quality?.verdict || "\u767B\u8BB0\u8D28\u91CF\u7ED3\u8BBA", registered]
        ];
      case "S7":
        return [
          ["\u751F\u6210\u9A8C\u6536\u62A5\u544A", registered],
          [run.delivery?.status === "patch_ready" ? runtimePatch(run) ? "\u8FD0\u884C\u65F6\u8865\u4E01\u53EF\u4E0B\u8F7D" : "SGLang \u8865\u4E01\u53EF\u4E0B\u8F7D" : registered ? "\u6682\u65E0\u901A\u8FC7\u6821\u9A8C\u7684\u5339\u914D\u8865\u4E01" : "\u6838\u5BF9\u8865\u4E01\u548C\u9002\u7528\u7684\u6E90\u7801\u7248\u672C", run.delivery?.status === "patch_ready"]
        ];
    }
  }
  let inspectedStage = null;
  let stageContext = "";
  function inspectStage(code) {
    inspectedStage = code;
    renderStageDetail(state2.run);
  }
  function appendDevelopment(row, info) {
    const { candidate, files: files2, reason, updated_at } = info.dev;
    const detail = element5("div", "");
    detail.className = "dev-detail";
    if (candidate) {
      const line = element5("p", "\u5019\u9009 ");
      line.append(raw(candidate));
      detail.append(line);
    }
    if (Array.isArray(files2) && files2.length) {
      const line = element5("p", "\u5DF2\u751F\u6210 ");
      line.append(raw(files2.join("\u3001")));
      detail.append(line);
    }
    if (reason) {
      const note = element5("p", reason);
      note.className = ["held", "failed"].includes(info.status) ? "diagnostic dev-reason" : "diagnostic";
      detail.append(note);
    }
    if (updated_at) {
      const date = new Date(updated_at);
      const stamp = document.createElement("small");
      stamp.textContent = "\u6700\u8FD1\u66F4\u65B0 " + (Number.isNaN(date.getTime()) ? updated_at : formatDate(stamp, date, "datetime"));
      detail.append(stamp);
    }
    if (detail.childElementCount) row.append(detail);
  }
  function renderStageDetail(run) {
    const current = run.next_stage;
    const code = inspectedStage || current || run.completed_stages.at(-1) || "S0";
    const evidence = state2.report?.evidence || {};
    const { complete: registered, skipped, name } = stages2.find((stage) => stage.code === code);
    const failedPerf = evidence.s5_performance?.verdict === "\u6027\u80FD\u672A\u901A\u8FC7" || run.s5?.worker_step === "performance_gate";
    const paused = ["paused", "interrupted", "pausing"].includes(run.status) || run.control === "resume";
    const heading = element5("div", "");
    const start = code === current ? nextStart(run) : null;
    $("stage-action").hidden = !start;
    if (start) {
      $("stage-action-copy").textContent = start.detail;
      $("start-stage").textContent = start.label;
    }
    heading.className = registered && code !== current ? "step-heading completed" : "step-heading";
    const progress = run[code.toLowerCase()] || {};
    const showCount = code === "S5" && comparisonRoundLabel(run, progress) || code === "S6" && qualityRoundLabel(run, progress);
    const summary = showCount ? `\u5DF2\u5B8C\u6210 ${progress.completed_sessions}/${progress.planned_sessions} \u8F6E` : code === current ? labelFor(run) : registered ? "\u5DF2\u5B8C\u6210" : skipped ? "\u5DF2\u8DF3\u8FC7" : "\u672A\u5F00\u59CB";
    heading.append(element5("strong", code + " " + name), element5("span", summary));
    const list = element5("ol", "");
    list.className = "step-list";
    let next = true;
    stageSteps(run, code, evidence).forEach(([text2, recorded, dev, references], i) => {
      const skip = skipped || code === "S7" && i === 1 && ["not_eligible", "awaiting_build"].includes(run.delivery?.status) || code === "S5" && i === 3 && failedPerf;
      const done = !skip && (recorded || registered && code !== "S7");
      const active2 = next && !done && !skip && code === current;
      if (active2) next = false;
      const row = element5("li", "");
      row.className = skip ? "skip" : done ? "saved" : active2 ? "next" : "";
      const icon2 = element5("span", skip ? "\u2013" : done ? "\u2713" : String(i + 1));
      icon2.setAttribute("aria-hidden", "true");
      const status = skip ? "\u5DF2\u8DF3\u8FC7" : done ? "\u5DF2\u5B8C\u6210" : active2 ? paused ? "\u5F85\u7EE7\u7EED" : run.status === "failed" ? "\u9700\u68C0\u67E5" : "\u5F53\u524D\u6B65\u9AA4" : "\u5F85\u6267\u884C";
      row.append(icon2, element5("span", text2), element5("small", active2 && dev?.label ? dev.label : status));
      if (dev) appendDevelopment(row, dev);
      if (references) {
        const titles = references.slice(0, 3).map((item) => item?.title || item?.id).filter(Boolean);
        const detail = element5("div", `\u5916\u90E8\u53C2\u8003 ${references.length} \u6761`);
        if (titles.length) detail.append(raw(" \xB7 " + titles.join("\u3001")));
        detail.className = "dev-detail";
        row.append(detail);
      }
      list.append(row);
    });
    $("stage-detail").replaceChildren(heading, list);
    const localCaptures = code === "S3" && (run.task_managed || run.automation?.mode !== "autonomous");
    renderCaptures(run.run_id, localCaptures ? run.s3?.capture_history : []);
    if (code === "S3") {
      const capture = captureSummary(run);
      const detail = code === current && run.automation?.mode === "autonomous" ? run.automation.detail : "";
      const submissions = s3Submissions(run);
      if (capture || submissions || detail) {
        const note = element5("p", [[submissions, capture].filter(Boolean).join(" \xB7 "), detail].filter(Boolean).join("\n"));
        note.className = "capture-summary diagnostic";
        heading.after(note);
      }
    }
    $("stages").querySelectorAll("button").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.code === code)));
  }
  function renderStages(run) {
    const context2 = archive + "/" + run.run_id + "/" + run.next_stage;
    if (context2 !== stageContext) inspectedStage = null;
    stageContext = context2;
    stages2 = stageNames.map((_, index) => {
      const code = "S" + index;
      const name = stageTitle(run, code);
      const complete = run.completed_stages.includes(code);
      const skipped = code === "S6" && !complete && (run.next_stage === "S7" || run.completed_stages.includes("S7"));
      return { code, name, complete, current: run.next_stage === code, skipped };
    });
    $("stages").replaceChildren(...stages2.map(({ code, name, complete, current }) => {
      const item = element5("li", "");
      item.className = "stage";
      const button = element5("button", "");
      button.type = "button";
      button.dataset.code = code;
      button.setAttribute("aria-controls", "stage-detail");
      if (complete) {
        item.classList.add("done");
        button.setAttribute("aria-label", code + " " + name + "\uFF0C\u5DF2\u5B8C\u6210");
      } else if (current) {
        item.classList.add("current");
        if (run.status === "running" || code === "S3" && (automating(run) || developmentInfo(run)?.status === "running")) item.classList.add("running");
        button.setAttribute("aria-current", "step");
      }
      button.append(element5("strong", code), element5("span", name));
      button.addEventListener("click", () => inspectStage(code));
      item.append(button);
      return item;
    }));
  }
  function nextStart(run) {
    if (readOnlyReason() || run.task_managed || progressError || settings().agent && !fresh) return null;
    if (run.control === "resume" && (run.automation?.inflight || run.automation?.demand_inflight)) return null;
    if (run.control === "resume" && settings().agent?.engine === "agh" && !settings().agent.ready) {
      return { setup: true, label: "\u914D\u7F6E\u52A9\u624B", detail: "\u7EE7\u7EED\u81EA\u52A8\u63A8\u8FDB\u524D\uFF0C\u8BF7\u5148\u6D4B\u8BD5\u5E76\u4FDD\u5B58 AGH \u6A21\u578B\u3002" };
    }
    if (run.automation?.mode === "reuse" && run.next_stage === "S3" && run.control === "resume") {
      if (["expired", "done"].includes(run.automation.phase)) return null;
      return { url: "/resume", label: "\u7EE7\u7EED\u8FD0\u884C", detail: "\u6309\u672C\u6B21\u590D\u7528\u7B56\u7565\u7EE7\u7EED\uFF0C\u4E0D\u6388\u6743\u81EA\u4E3B\u5F00\u53D1\u3002", body: {} };
    }
    if (run.automation?.mode === "autonomous" && run.next_stage === "S3") {
      const { phase, approval } = run.automation;
      if (run.control === "resume" && ["held", "paused", "idle_timeout", "probe_timeout"].includes(phase)) {
        const detail = phase === "probe_timeout" ? `\u5728\u5269\u4F59\u9884\u7B97\u5185\u91CD\u65B0\u68C0\u67E5\u540C\u4E00\u7248\u8865\u4E01\uFF0C${approval === "auto" ? "\u6309\u539F\u6388\u6743\u81EA\u52A8\u5BA1\u6279" : "\u91CD\u65B0\u5BA1\u6279"}\u540E\u518D\u5B9E\u6D4B\uFF0C\u4E0D\u91CD\u590D\u8BA1\u6B21\u3002` : phase === "idle_timeout" ? "\u672A\u5B8C\u6210\u7684\u8349\u7A3F\u4E0D\u8BA1\u6B21\u3002\u6CBF\u7528\u539F\u6388\u6743\u548C\u5269\u4F59\u9884\u7B97\u7EE7\u7EED\u5F00\u53D1\u3002" : "\u6CBF\u7528\u521B\u5EFA\u65F6\u7684\u6388\u6743\u548C\u5269\u4F59\u9884\u7B97\uFF0C\u6838\u5BF9\u5DF2\u4FDD\u5B58\u7684\u7ED3\u679C\u540E\u7EE7\u7EED\u3002";
        return { url: "/resume", label: "\u7EE7\u7EED\u8FD0\u884C", detail, body: {} };
      }
      if (run.control !== "pause" && run.control !== "stopping") return null;
    }
    if (run.next_stage === "S0" && run.s0?.worker_step === "wait_for_9b_s7") {
      if (run.control === "pause") return { url: "/pause", label: "\u6682\u505C\u6392\u961F", detail: "\u5192\u70DF\u7ED3\u679C\u5DF2\u4FDD\u5B58\u3002\u7B49 9B \u5B8C\u6210 S7 \u540E\uFF0C27B \u4F1A\u81EA\u52A8\u7EE7\u7EED\u3002", body: {} };
      if (run.control === "resume") return { url: "/resume", label: "\u65AD\u70B9\u7EED\u8DD1", detail: "\u6062\u590D\u6392\u961F\uFF0C\u4FDD\u7559\u5192\u70DF\u7ED3\u679C\u30029B \u5B8C\u6210 S7 \u540E\u624D\u4F1A\u7EE7\u7EED\u3002", body: {} };
      return null;
    }
    if (run.control === "stopping") return { url: "/pause", label: "\u786E\u8BA4\u6682\u505C", detail: "\u6B63\u5728\u91CA\u653E\u8D44\u6E90\uFF0C\u5982\u957F\u65F6\u95F4\u672A\u7ED3\u675F\u53EF\u91CD\u65B0\u68C0\u67E5\u3002", body: {} };
    if (run.control === "resume" && run.next_stage === "S3" && run.s3?.blocked && !run.s3.development) {
      return { url: "/resume", label: "\u63A5\u7EED\u5F00\u53D1", detail: "\u4FDD\u7559\u5DF2\u6709\u6D4B\u91CF\u7ED3\u679C\uFF0C\u4ECE S3 \u7EE7\u7EED\u7814\u7A76\u5E76\u5F00\u53D1\u65B0\u8865\u4E01\u3002", body: {} };
    }
    if (run.control === "pause") return { url: "/pause", label: "\u6682\u505C", detail: "\u786E\u8BA4\u6682\u505C\u540E\u505C\u6B62\u8BA1\u65F6\u3002\u4FDD\u7559\u5DF2\u5B8C\u6210\u7684\u7ED3\u679C\uFF0C\u672A\u5B8C\u6210\u7684\u8F6E\u6B21\u5C06\u91CD\u8DD1\uFF0C\u7528\u65F6\u7D2F\u8BA1\u3002", body: {} };
    if (run.control === "resume") return { url: "/resume", label: run.status === "paused" ? "\u7EE7\u7EED\u8FD0\u884C" : "\u65AD\u70B9\u7EED\u8DD1", detail: "\u6838\u5BF9\u5DF2\u4FDD\u5B58\u7684\u7ED3\u679C\uFF0C\u63A5\u7740\u81EA\u52A8\u5F80\u4E0B\u8DD1\u3002", body: {} };
    if (run.required_action === "confirm_s0_protocol" && run.next_stage === "S0") {
      return {
        url: "/s0",
        label: "\u786E\u8BA4\u5E76\u542F\u52A8 S0",
        detail: "\u6CBF\u7528\u51BB\u7ED3\u914D\u7F6E\u3001\u53C2\u8003\u8D1F\u8F7D\u548C GSM8K 1,319 \u9898\u534F\u8BAE\uFF0C\u56DE\u653E 41 \u6761\u5192\u70DF\u8BF7\u6C42\u3002",
        body: { benchmark: "gsm8k", launch_config: "frozen_site", confirmation: "\u6CBF\u7528\u51BB\u7ED3\u914D\u7F6E\u3001\u53C2\u8003\u8D1F\u8F7D\u548C GSM8K 1,319 \u9898\u534F\u8BAE\uFF0C\u542F\u52A8 S0 \u5192\u70DF\u3002" }
      };
    }
    if (run.next_stage === "S1" && run.status === "pending") {
      return {
        url: "/s1",
        label: "\u6CBF\u7528\u51BB\u7ED3\u914D\u7F6E\uFF0C\u542F\u52A8 S1",
        detail: "\u5728\u540C\u4E00\u914D\u7F6E\u4E0B\u8DD1 4 \u8F6E\u6027\u80FD A/A \u548C 2 \u8F6E GSM8K \u8D28\u91CF\u57FA\u7EBF\u3002",
        body: { launch_config: "frozen_site", confirmation: "\u6CBF\u7528\u672C\u6B21\u51BB\u7ED3\u914D\u7F6E\uFF0C\u542F\u52A8 S1 \u57FA\u7EBF\u6D4B\u91CF\u3002" }
      };
    }
    if (run.next_stage === "S2" && run.status === "pending") {
      return {
        url: "/s2",
        label: "\u6CBF\u7528\u51BB\u7ED3\u914D\u7F6E\uFF0C\u542F\u52A8 S2",
        detail: "\u56DE\u653E P1 \u51BB\u7ED3\u6D41\u91CF\uFF0C\u91C7\u96C6 GPU \u8FFD\u8E2A\u548C\u6279\u6B21\u65E5\u5FD7\uFF0C\u7EDF\u8BA1\u7B97\u5B50\u8017\u65F6\u3002",
        body: { launch_config: "frozen_site", confirmation: "\u6CBF\u7528\u672C\u6B21\u51BB\u7ED3\u914D\u7F6E\uFF0C\u542F\u52A8 S2 \u6027\u80FD\u91C7\u96C6\u3002" }
      };
    }
    if (run.managed && run.next_stage === "S3") {
      if (run.status === "pending" && !run.s3?.development) {
        return {
          url: "/s3",
          label: "\u751F\u6210 S3 \u7B5B\u9009\u6750\u6599",
          detail: "\u6309 S2 \u5B9E\u6D4B\u6570\u636E\u6574\u7406\u70ED\u70B9\u548C\u5916\u90E8\u53C2\u8003\uFF0C\u4F9B\u5019\u9009\u590D\u6838\u3002",
          body: {}
        };
      }
      if (run.required_action === "register_s3") {
        return {
          url: "/s3/review",
          label: "\u786E\u8BA4\u5E76\u767B\u8BB0 S3",
          detail: "\u63D0\u4EA4\u5DF2\u590D\u6838\u7684\u5019\u9009\u7ED3\u8BBA\uFF0C\u7531 PAA \u68C0\u67E5\u7B5B\u9009\u8BC1\u636E\u3002",
          body: { confirmation: "\u901A\u8FC7\u63A7\u5236\u53F0\u786E\u8BA4 S3 \u7B5B\u9009\u7ED3\u8BBA\u3002" }
        };
      }
    }
    if (run.managed && run.next_stage === "S4" && run.status === "pending" && run.s4?.eligible_candidate) {
      const candidate = run.s4.eligible_candidate;
      return {
        url: "/s4",
        label: `\u9A8C\u8BC1 ${candidate}`,
        detail: "\u4F7F\u7528\u51BB\u7ED3\u914D\u7F6E\u68C0\u67E5\u7CBE\u5EA6\u3001\u5F00\u5173\u5173\u95ED\u540E\u7684\u590D\u73B0\u7ED3\u679C\u548C\u670D\u52A1\u5192\u70DF\u3002",
        body: { candidate, launch_config: "frozen_site", confirmation: `\u9009\u62E9 ${candidate}\uFF0C\u6CBF\u7528\u51BB\u7ED3\u914D\u7F6E\u542F\u52A8 S4\u3002` }
      };
    }
    if (run.managed && run.next_stage === "S5") {
      if (["resume_s5", "review_s5_interruption"].includes(run.required_action)) {
        return { url: "/resume", label: "\u65AD\u70B9\u7EED\u8DD1", detail: "\u6838\u5BF9\u5DF2\u4FDD\u5B58\u7684\u7ED3\u679C\u540E\u7EE7\u7EED S5\u3002", body: {} };
      }
      if (run.s5?.pause_supported && ["running", "queued"].includes(run.status)) {
        return { url: "/pause", label: "\u6682\u505C", detail: "\u5F53\u524D\u8FD9\u6B21\u6D4B\u91CF\u5B8C\u6210\u5E76\u4FDD\u5B58\u540E\u6682\u505C\uFF0C\u91CA\u653E GPU\u3002", body: {} };
      }
      if (run.status === "pending") {
        return {
          url: "/s5",
          label: "\u542F\u52A8 S5 \u6027\u80FD\u5BF9\u7167",
          // 界面说明和请求都沿用冻结门槛。
          detail: "\u6CBF\u7528\u51BB\u7ED3\u6D41\u91CF\u548C\u5168\u90E8\u9A8C\u6536\u95E8\u69DB\u3002\u901A\u8FC7\u540E\u91C7\u96C6\u4E24\u4EFD\u673A\u5236\u8FFD\u8E2A\u3002",
          body: { launch_config: "frozen_site", p2_role: "frozen_site", confirmation: "\u540C\u610F\u6CBF\u7528\u51BB\u7ED3\u914D\u7F6E\u53CA\u5168\u90E8\u9A8C\u6536\u95E8\u69DB\u542F\u52A8 S5\uFF0C\u901A\u8FC7\u540E\u91C7\u96C6\u4E24\u4EFD\u8FFD\u8E2A\u3002" }
        };
      }
      if (run.required_action === "review_api_s5") {
        return {
          url: "/s5/review",
          label: "\u6838\u5BF9\u5E76\u767B\u8BB0 S5",
          detail: "\u6838\u5BF9\u4E24\u4EFD\u8FFD\u8E2A\u53CA\u76EE\u6807\u7B97\u5B50\u7684\u5DE5\u4F5C\u8DEF\u5F84\u540E\uFF0C\u586B\u5199\u590D\u6838\u7ED3\u8BBA\u3002",
          body: { confirmation: "\u5DF2\u6838\u5BF9\u57FA\u7EBF\u4E0E\u5019\u9009\u7684 S5 \u673A\u5236\u8FFD\u8E2A\u3002" },
          mechanismReview: true
        };
      }
    }
    if (run.managed && run.status === "pending" && run.next_stage === "S6") {
      return {
        url: "/s6",
        label: "\u542F\u52A8 S6 \u8D28\u91CF\u9A8C\u6536",
        detail: "\u6309\u51BB\u7ED3\u534F\u8BAE\u8FD0\u884C\u5C01\u5B58\u9898\u548C\u957F\u4E0A\u4E0B\u6587\u63A2\u9488\u3002\u63A2\u9488\u7ED3\u679C\u4EC5\u4F5C\u89C2\u5BDF\u3002",
        body: { launch_config: "frozen_site", confirmation: "\u540C\u610F\u6CBF\u7528\u51BB\u7ED3\u914D\u7F6E\uFF0C\u542F\u52A8 S6 \u5C01\u5B58\u96C6\u548C\u957F\u4E0A\u4E0B\u6587\u63A2\u9488\u3002" }
      };
    }
    if (run.managed && run.next_stage === "S7" && run.delivery?.status === "awaiting_report") {
      return {
        url: "/s7",
        label: "\u751F\u6210 S7 \u9A8C\u6536\u62A5\u544A",
        detail: "\u6309\u5DF2\u767B\u8BB0\u7684\u9A8C\u6536\u8BC1\u636E\u751F\u6210\u62A5\u544A\uFF0C\u5E76\u66F4\u65B0\u8865\u4E01\u4EA4\u4ED8\u72B6\u6001\u3002",
        body: {}
      };
    }
    return null;
  }
  function renderDelete(run) {
    const developing = automating(run) || run.next_stage === "S3" && developmentInfo(run)?.status === "running";
    $("delete-run").hidden = Boolean(readOnlyReason()) || !run.managed || Boolean(run.task_managed);
    $("delete-run").disabled = deleting || Boolean(progressError) || settings().agent && !fresh || developing || ["queued", "running", "pausing"].includes(run.status);
    return developing;
  }
  function renderRun(run) {
    state2.run = run;
    $("placeholder").hidden = true;
    $("detail").hidden = false;
    $("model").textContent = run.model;
    $("run-id").textContent = run.run_id;
    $("run-policy").textContent = runPolicy(run);
    const { elapsed_minutes: minutes, hours, clock_paused: frozen } = run.automation || {};
    const timer = $("run-clock");
    timer.hidden = !Number.isInteger(minutes);
    if (!timer.hidden) {
      const elapsed = minutes ? `${Math.floor(minutes / 60)} \u5C0F\u65F6 ${minutes % 60} \u5206\u949F` : "\u4E0D\u5230 1 \u5206\u949F";
      timer.textContent = `\u5B9E\u9A8C\u7528\u65F6 ${elapsed} / ${hours} \u5C0F\u65F6${frozen ? " \xB7 \u8BA1\u65F6\u5DF2\u6682\u505C" : ""}`;
    }
    const reason = readOnlyReason();
    $("task-managed").hidden = Boolean(reason) || !run.task_managed;
    $("run-status").textContent = labelFor(run);
    const developing = renderDelete(run);
    $("run-status").dataset.status = run.automation?.phase === "approval" ? "needs_human" : developing ? "running" : run.status;
    const busy = developing || ["queued", "running", "pausing"].includes(run.status);
    const advice = reason || (busy ? "\u4EFB\u52A1\u8FD0\u884C\u4E2D\uFF0C\u8BF7\u6682\u7F13\u5347\u7EA7\u63D2\u4EF6\u3002" : "");
    $("run-advice").textContent = advice;
    $("run-advice").hidden = !advice;
    automation.render(run, fresh, reason);
    renderStages(run);
    const index = state2.runs.findIndex((row) => row.run_id === run.run_id);
    if (index >= 0) {
      const changed = labelFor(state2.runs[index]) !== labelFor(run) || runPolicy(state2.runs[index]) !== runPolicy(run);
      state2.runs[index] = run;
      if (changed) renderRuns();
    }
    renderReport2(state2.report, run);
  }
  function renderReview() {
    const run = state2.run;
    const baseline2 = state2.report?.evidence?.baseline_performance;
    const accepting = !readOnlyReason() && !run?.task_managed && run?.required_action === "accept_baseline";
    $("review-form").hidden = !accepting || !baseline2?.aa_sha256 || !fresh || Boolean(reportError);
    let copy = "S1 \u6D4B\u91CF\u5B8C\u6210\u540E\uFF0C\u53EF\u4EE5\u63D0\u4EA4\u57FA\u7EBF\u9A8C\u6536\u51B3\u5B9A\u3002";
    if (run?.task_managed) {
      copy = "\u6B64\u5B9E\u9A8C\u7531 API \u4EFB\u52A1\u7BA1\u7406\u3002\u8BF7\u5728\u300CAPI \u4EFB\u52A1\u300D\u4E2D\u67E5\u770B\u5E76\u63D0\u4EA4\u5BA1\u6279\u51B3\u5B9A\u3002";
    } else if (run?.s1?.review_decision) {
      copy = "\u5DF2\u8BB0\u5F55\u51B3\u5B9A\uFF1A" + decisionNames[run.s1.review_decision] + "\u3002";
    } else if (accepting) {
      copy = progressError || reportError || (baseline2?.aa_sha256 ? "\u6838\u5BF9\u6027\u80FD\u548C\u8D28\u91CF\u7ED3\u679C\u540E\u63D0\u4EA4\u51B3\u5B9A\u3002" : baseline2 ? "\u62A5\u544A\u7F3A\u5C11\u57FA\u7EBF\u6458\u8981\uFF0C\u8BF7\u5237\u65B0\u4EFB\u52A1\u540E\u518D\u6838\u5BF9\u3002" : "\u6D4B\u91CF\u5DF2\u5B8C\u6210\uFF0C\u6B63\u5728\u8BFB\u53D6\u9A8C\u6536\u6240\u9700\u62A5\u544A\u3002");
    }
    $("review-copy").textContent = readOnlyReason() || copy;
  }
  function quantity(value, scale2, places, unit) {
    return Number.isFinite(value) ? (value * scale2).toFixed(places) + unit : "\u2014";
  }
  function renderReport2(report2, run) {
    state2.report = report2;
    if (run && state2.run?.run_id === run.run_id) renderStageDetail(state2.run);
    const evidence = report2?.evidence || {};
    const baseline2 = evidence.baseline_performance;
    $("report-meta").textContent = baseline2 ? baseline2.human_accepted ? "\u5DF2\u9A8C\u6536" : "\u5F85\u9A8C\u6536" : "";
    const quality = evidence.baseline_quality;
    $("report-empty").hidden = Boolean(baseline2 || quality);
    $("report-empty").textContent = reportError || (run?.s1?.performance_ready ? "\u6B63\u5728\u8BFB\u53D6\u57FA\u7EBF\u62A5\u544A\u3002" : "\u57FA\u7EBF\u6D4B\u91CF\u5B8C\u6210\u540E\u4F1A\u663E\u793A\u62A5\u544A\u3002");
    $("measurement-content").hidden = !baseline2 && !quality;
    if (baseline2 || quality) {
      const phases2 = baseline2?.phases || {};
      const phaseData = Object.values(phases2);
      const rounds = Object.values(quality?.rounds || {});
      $("noise").textContent = quantity(baseline2?.noise_log_sd, 100, 3, "%");
      $("errors").textContent = phaseData.length && phaseData.every((phase) => Number.isInteger(phase?.errors)) ? String(phaseData.reduce((total, phase) => total + phase.errors, 0)) : "\u2014";
      $("quality").textContent = rounds.length ? rounds.map((row) => row?.correct ?? "\u2014").join("\u3001") + " / " + (quality.questions ?? "\u2014") : "\u2014";
      const specs = [
        ["\u7AEF\u5230\u7AEF\u5E73\u5747\u8017\u65F6", "mean_e2e_s", 1, 2, " \u79D2"],
        ["\u9996 token P50", "mean_ttft_p50_s", 1e3, 0, " ms"],
        ["\u9996 token P95", "mean_ttft_p95_s", 1, 2, " \u79D2"],
        ["\u6BCF\u8F93\u51FA token \u8017\u65F6", "mean_tpot_tokw_s", 1e3, 2, " ms"]
      ];
      $("metrics").replaceChildren(...specs.map(([label2, field, scale2, places, unit]) => {
        const row = document.createElement("tr");
        const heading = element5("th", label2);
        heading.scope = "row";
        row.append(heading, ...["P1", "P2"].map((phase) => element5("td", quantity(phases2[phase]?.[field], scale2, places, unit))));
        return row;
      }));
    }
    const other = [];
    if (Number.isInteger(evidence.s0_smoke?.requests)) other.push(["S0 \u5192\u70DF\u8BF7\u6C42", String(evidence.s0_smoke.requests) + " \u6761"]);
    if (evidence.profiling) other.push(["S2 GPU \u65F6\u95F4\u5F52\u56E0\u8986\u76D6\u7387", quantity(evidence.profiling.coverage_pct, 1, 2, "%")]);
    if (evidence.s3_screening) {
      const screening = evidence.s3_screening;
      const references = screeningReferences(screening);
      if (Number.isInteger(screening.kernel_count)) other.push(["S3 \u7B5B\u67E5\u8303\u56F4", `${screening.kernel_count} \u4E2A\u70ED\u70B9`]);
      if (references) other.push(["S3 \u5916\u90E8\u53C2\u8003", `${references.length} \u6761`]);
      for (const row of Array.isArray(screening.categories) ? screening.categories : []) {
        if (row?.name) {
          const term = element5("dt", "S3 \u70ED\u70B9\u5360\u6BD4");
          term.append(raw(" \xB7 " + row.name));
          other.push([term, quantity(row.pct_gpu, 1, 2, "%")]);
        }
      }
    }
    const s5 = evidence.s5_performance?.metrics?.["P1:tpot_tokw"];
    if (s5) other.push(["S5 P1 \u6BCF\u8F93\u51FA token \u8017\u65F6\u53D8\u5316", quantity(s5.change_pct, 1, 2, "%")]);
    const p2 = evidence.s5_stress?.arms;
    if (p2) {
      const measuredRole = evidence.s5_performance?.metrics?.["P2:e2e_mean"]?.role;
      const primary = evidence.s5_stress?.primary_metrics?.includes("e2e_mean");
      const role = measuredRole === "primary" ? "\u4E3B\u9A8C\u6536" : measuredRole === "ni" ? "\u975E\u52A3\u9A8C\u6536" : measuredRole ? "\u4EC5\u62A5\u544A" : primary ? "\u4E3B\u9A8C\u6536" : evidence.s5_stress?.role === "stress_only" ? "\u4EC5\u538B\u6D4B" : "\u53E3\u5F84\u5F85\u6838\u5BF9";
      other.push([`S5 P2 \u5E73\u5747\u7AEF\u5230\u7AEF\u8017\u65F6 \xB7 ${role}`, [p2.O, p2.Q].map((row) => quantity(row?.e2e_mean_s, 1, 2, " \u79D2")).join(" \u2192 ")]);
    }
    const traced = evidence.s5_mechanism?.arms;
    if (traced) other.push(["S5 \u673A\u5236\u8FFD\u8E2A", `${traced.TRACE_O?.kernel_calls ?? "\u2014"} \u2192 ${traced.TRACE_Q?.kernel_calls ?? "\u2014"} \u6B21 kernel \u8C03\u7528`]);
    const s6 = evidence.s6_quality;
    if (s6) {
      other.push(["S6 \u8D28\u91CF\u9A8C\u6536", s6.verdict]);
      other.push(["S6 \u6B63\u786E\u7387\u53D8\u5316", quantity(s6.accuracy?.diff_pp, 1, 2, " \u4E2A\u767E\u5206\u70B9")]);
    }
    if (run?.delivery?.status === "awaiting_build") other.push(["S7 \u8865\u4E01\u4EA4\u4ED8", "\u6682\u65E0\u901A\u8FC7\u6821\u9A8C\u7684\u5339\u914D\u8865\u4E01"]);
    if (run?.delivery?.status === "not_eligible") other.push(["S7 \u8865\u4E01\u4EA4\u4ED8", "\u672C\u8F6E\u4E0D\u4EA4\u4ED8"]);
    const reportLink = $("s7-report-link");
    const hasReport = Boolean(evidence.s7_report);
    reportLink.hidden = !hasReport;
    const patchLink = $("s7-patch-link");
    const patchLabel = run?.delivery?.status === "patch_ready" ? runtimePatch(run) ? "\u4E0B\u8F7D\u8FD0\u884C\u65F6\u8865\u4E01" : "\u4E0B\u8F7D SGLang \u8865\u4E01" : "";
    patchLink.textContent = patchLabel;
    patchLink.hidden = !patchLabel;
    if (patchLabel) {
      if (runtimePatch(run)) other.push(["\u4EA4\u4ED8\u8303\u56F4", "\u8FD0\u884C\u65F6\u8865\u4E01\uFF0C\u5C1A\u672A\u5B8C\u6210\u72EC\u7ACB\u6E90\u7801\u590D\u6D4B"]);
      if (run.delivery.base_commit) other.push(["\u8865\u4E01\u9002\u7528\u7684 SGLang \u63D0\u4EA4", rawElement("dd", run.delivery.base_commit)]);
    }
    const hasEvidence = Boolean(other.length || hasReport || patchLabel);
    $("other-evidence").hidden = !hasEvidence;
    $("evidence-items").replaceChildren(...other.map(([term, value]) => {
      const item = document.createElement("div");
      item.append(typeof term === "string" ? element5("dt", term) : term, value instanceof HTMLElement ? value : element5("dd", value));
      return item;
    }));
    renderReview();
    if (canvas) {
      const stopped = run.control === "stopping" || run.status === "pausing";
      const approval = run.automation?.phase === "approval";
      const s3 = run.next_stage === "S3";
      const dev = s3 && developmentInfo(run);
      const submissions = s3 && s3Submissions(run);
      const researching = s3 && (automating(run) || dev?.status === "running");
      const held = s3 && (["held", "idle_timeout", "probe_timeout"].includes(run.automation?.phase) || dev?.status === "held");
      const badge = stopped ? "\u6B63\u5728\u6682\u505C" : approval ? "\u5F85\u5BA1\u6279" : researching || held ? labelFor(run) : run.candidate_result === "pass" ? "\u9A8C\u6536\u901A\u8FC7" : run.candidate_result === "fail" ? "\u9A8C\u6536\u672A\u901A\u8FC7" : statusNames[run.status] || "\u5F85\u6838\u5BF9";
      const tone = stopped || approval || held ? "warn" : researching ? "live" : run.candidate_result === "fail" || ["needs_human", "failed", "interrupted"].includes(run.status) ? "warn" : run.candidate_result === "pass" ? "ready" : run.status === "running" || automating(run) ? "live" : "idle";
      canvas.render({
        run,
        stages: stages2,
        evidence,
        badge,
        tone,
        submissions,
        archive,
        readOnly: readOnlyReason(),
        status: labelFor(run),
        start: nextStart(run),
        runtime: runtimePatch(run),
        hasReport,
        patchLabel,
        hasEvidence,
        problem: progressError || reportError
      });
    }
  }
  function syncStatus(message, stale = false) {
    const status = $("progress-status");
    status.toggleAttribute("data-stale", stale);
    status.textContent = lastSync ? `${message} \xB7 \u4E0A\u6B21\u540C\u6B65 ${lastSync}` : message;
  }
  function stopSync() {
    clearTimeout(progressTimer);
    watcher++;
    syncing = false;
  }
  function checkRun(run, id) {
    if (run?.read_error || run?.run_id !== id || !Array.isArray(run.completed_stages) || !run.status) {
      throw Error("\u5B9E\u9A8C\u8FDB\u5EA6\u4E0E\u5F53\u524D\u9009\u62E9\u4E0D\u7B26\u3002");
    }
    return run;
  }
  async function loadList(preferredId, current) {
    listGeneration++;
    more.disabled = true;
    const data = await pages.load(api, current);
    if (!current()) return;
    const runs = data.items;
    const id = preferredId || state2.id;
    let linked;
    if (id && !runs.some((run) => run.run_id === id)) {
      try {
        linked = checkRun(await snapshot(endpoint(id)), id);
        runs.push(linked);
      } catch (error) {
        if (error.runtimeError || error.status !== 404 || preferredId) throw error;
      }
      if (!current()) return;
    }
    more.hidden = !data.hasMore;
    more.disabled = false;
    const index = runs.findIndex((run) => run.run_id === id);
    if (index >= 0 && id === state2.id) runs[index] = state2.run;
    const selected = runs[index];
    state2.runs = runs.sort((a, b) => b.run_id.localeCompare(a.run_id));
    const next = selected || state2.runs[0];
    if ((next?.run_id ?? null) !== state2.id) selectRun(next);
    else renderRuns();
    return linked;
  }
  async function sync({ list = false, preferredId, checkTarget, force = false } = {}) {
    if (signal.aborted || !isVisible()) return;
    stopSync();
    const version = watcher;
    const current = () => !signal.aborted && isVisible() && watcher === version;
    syncing = true;
    runtimeFailed = false;
    pendingList = list ? { list, preferredId, checkTarget } : void 0;
    let delay = 3e3;
    if (force || list) syncStatus("\u6B63\u5728\u540C\u6B65");
    try {
      if (checkTarget) {
        const settings2 = await snapshot("/settings");
        if (!current() || !checkTarget(settings2)) return;
        if (!state2.run) showEntry();
      }
      const linked = list && await loadList(preferredId, current);
      if (!current()) return;
      pendingList = void 0;
      const id = state2.id;
      if (!id) {
        if (progressError) showEntry();
        progressError = "";
        return;
      }
      const run = linked || checkRun(await snapshot(endpoint(id)), id);
      if (!current()) return;
      const redraw = !fresh || force || list || JSON.stringify(run) !== JSON.stringify(state2.run);
      const needReport = redraw || reportError || !state2.report;
      fresh = true;
      progressError = "";
      lastSync = formatDate($("progress-status"), /* @__PURE__ */ new Date(), "clock");
      if (redraw) renderRun(run);
      if (needReport) {
        try {
          const report2 = await snapshot(endpoint(id, "/report"));
          if (!current()) return;
          if (report2?.read_error || report2?.run_id !== id || !report2.evidence) throw Error("\u62A5\u544A\u4E0E\u5B9E\u9A8C\u4E0D\u7B26\u3002");
          reportError = "";
          renderReport2(report2, state2.run);
        } catch (error) {
          if (error.runtimeError) throw error;
          if (!current()) return;
          reportError = "\u62A5\u544A\u8BFB\u53D6\u5931\u8D25\uFF0C\u6B63\u5728\u91CD\u8BD5\u3002";
          renderReport2(state2.report, state2.run);
          delay = 4e3;
        }
      }
      syncStatus(reportError ? "\u62A5\u544A\u91CD\u8BD5\u4E2D" : archive ? "\u5386\u53F2\u5FEB\u7167" : "\u5B9E\u65F6\u540C\u6B65", Boolean(reportError));
    } catch (error) {
      if (!current()) return;
      delay = 4e3;
      runtimeFailed = Boolean(error.runtimeError);
      if (!runtimeFailed && error.status === 404 && !pendingList) pendingList = { list: true };
      progressError = runtimeFailed ? error.message : "\u6682\u65F6\u65E0\u6CD5\u540C\u6B65\uFF0C\u6B63\u5728\u91CD\u8BD5\u3002";
      fresh = false;
      syncStatus(runtimeFailed ? "\u8BFB\u53D6\u5931\u8D25" : "\u91CD\u65B0\u8FDE\u63A5\u4E2D", true);
      if (state2.run) renderRun(state2.run);
      else {
        $("runs-empty").textContent = runtimeFailed ? error.message : "\u4EFB\u52A1\u5217\u8868\u8BFB\u53D6\u5931\u8D25\uFF0C\u6B63\u5728\u91CD\u8BD5\u3002";
        canvas?.render({ run: null, archive, problem: progressError });
        if (runtimeFailed) $("placeholder").querySelector("p").textContent = error.message;
      }
    } finally {
      if (current()) {
        syncing = false;
        if (!runtimeFailed && !document.hidden && (state2.id || pendingList) && (!archive || progressError || reportError)) {
          progressTimer = setTimeout(() => sync(pendingList), delay);
        }
      }
    }
  }
  async function deliver(kind) {
    if (signal.aborted || !isVisible() || !state2.run || $("s7-" + kind + "-link").hidden) return;
    const selection = state2.selectionVersion;
    try {
      const data = await request(endpoint(state2.id, "/s7/" + kind));
      if (selection !== state2.selectionVersion) return;
      if (kind === "report") showReport(root, data, state2.id);
      else savePatch(data);
    } catch (error) {
      if (selection === state2.selectionVersion) notice(error.message, true);
    }
  }
  for (const kind of ["report", "patch"]) {
    $("s7-" + kind + "-link").addEventListener("click", (event) => {
      event.preventDefault();
      void deliver(kind);
    });
  }
  function selectRun(run) {
    automation.clear();
    state2.selectionVersion++;
    state2.id = run?.run_id ?? null;
    state2.run = run ?? null;
    state2.report = null;
    lastSync = progressError = reportError = "";
    fresh = false;
    $("review-form").reset();
    notice();
    renderRuns();
    if (run) {
      syncStatus("\u6B63\u5728\u540C\u6B65");
      renderRun(run);
    } else {
      $("detail").hidden = true;
      $("delete-run").hidden = true;
      showEntry();
      canvas?.render({ run: null, archive });
    }
  }
  function refresh(preferredId) {
    return sync({ list: true, preferredId });
  }
  function switchRelease(release) {
    if (archive === release) return;
    stopSync();
    listGeneration++;
    pages.reset();
    pendingList = void 0;
    archive = release;
    if (release && !Array.from(versions.options).some((option) => option.value === release)) {
      versions.add(new Option(`\u5386\u53F2\u7248\u672C \xB7 ${release.slice(0, 12)}`, release));
    }
    versions.value = release;
    versions.hidden = false;
    historyNote.textContent = readOnlyReason();
    more.hidden = true;
    state2.runs = [];
    selectRun(null);
    $("runs-empty").textContent = "\u6B63\u5728\u8BFB\u53D6\u4EFB\u52A1\u2026";
  }
  versions.onchange = () => {
    switchRelease(versions.value);
    void refresh();
  };
  historyButton.onclick = async () => {
    historyButton.disabled = true;
    historyNote.textContent = "\u6B63\u5728\u67E5\u627E\u5F53\u524D\u7528\u6237\u7684\u5386\u53F2\u5B9E\u9A8C\u2026";
    try {
      const { releases } = await request("/history");
      versions.replaceChildren(new Option("\u5F53\u524D\u5DE5\u4F5C\u533A", ""));
      for (const { release, reason, modified } of releases) {
        const option = new Option("", release);
        const date = modified ? formatDate(option, new Date(modified * 1e3), "date") + " \xB7 " : "";
        option.text = `${date}${release.slice(0, 12)} \xB7 \u53EA\u8BFB`;
        option.dataset.reason = option.title = reason;
        versions.add(option);
      }
      if (archive && !releases.some((row) => row.release === archive)) versions.add(new Option(`\u5386\u53F2\u7248\u672C \xB7 ${archive.slice(0, 12)}`, archive));
      versions.value = archive;
      versions.hidden = !archive && !releases.length;
      historyButton.textContent = "\u5237\u65B0\u5386\u53F2\u7248\u672C";
      historyNote.textContent = readOnlyReason() || (releases.length ? "\u5207\u6362\u7248\u672C\u67E5\u770B\u5386\u53F2\u8BB0\u5F55\uFF0C\u4E0D\u5F71\u54CD\u5F53\u524D\u4EFB\u52A1\u3002" : "\u5F53\u524D\u5DE5\u4F5C\u533A\u6682\u65E0\u5176\u4ED6\u7248\u672C\u3002");
    } catch (error) {
      historyNote.textContent = `\u672A\u80FD\u8BFB\u53D6\u5386\u53F2\u7248\u672C\uFF1A${error.message}`;
    } finally {
      historyButton.disabled = false;
    }
  };
  more.onclick = async () => {
    const version = ++listGeneration;
    more.disabled = true;
    try {
      const current = () => version === listGeneration && isVisible() && !signal.aborted;
      const page = await pages.load(api, current, true);
      if (!current()) return;
      const runs = page.items;
      if (state2.run) {
        const index = runs.findIndex((row) => row.run_id === state2.id);
        if (index < 0) runs.push(state2.run);
        else runs[index] = state2.run;
      }
      state2.runs = runs.sort((a, b) => b.run_id.localeCompare(a.run_id));
      more.hidden = !page.hasMore;
      renderRuns();
    } catch (error) {
      if (version === listGeneration) notice(`\u8BFB\u53D6\u66F4\u591A\u5B9E\u9A8C\u5931\u8D25\uFF1A${error.message}`, true);
    } finally {
      if (version === listGeneration) more.disabled = false;
    }
  };
  $("runs").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-run-id]");
    if (!button) return;
    if (button.dataset.runId !== state2.id) {
      selectRun(state2.runs.find((row) => row.run_id === button.dataset.runId));
      void sync();
    }
    canvas?.inspect("stage");
  });
  $("refresh").addEventListener("click", () => {
    notice();
    void reloadExperiments();
  });
  $("delete-run").addEventListener("click", async (event) => {
    const run = state2.run;
    if (readOnlyReason() || !run?.managed || run.task_managed || $("delete-run").disabled || automating(run) || ["queued", "running", "pausing"].includes(run.status)) return;
    if (!window.confirm(translate(event.currentTarget, "\u5220\u9664\u4EFB\u52A1 " + run.run_id + "\uFF1F\u4EFB\u52A1\u5C06\u4ECE\u63A7\u5236\u53F0\u79FB\u9664\uFF0C\u5B9E\u9A8C\u6570\u636E\u4F1A\u4FDD\u7559\u3002"))) return;
    const button = event.currentTarget;
    deleting = true;
    button.disabled = true;
    try {
      await request(endpoint(run.run_id), { method: "DELETE" });
      await refresh();
      notice("\u4EFB\u52A1\u5DF2\u5220\u9664\u3002");
    } catch (error) {
      notice(error.message, true);
    } finally {
      deleting = false;
      if (state2.run) renderDelete(state2.run);
    }
  });
  let checkSequence = 0;
  let checkedModel = null;
  const createButton = $("create-form").querySelector('button[type="submit"]');
  const modelPath = $("create-model-path");
  const picker = modelPicker($("create-model"), modelPath, supportsRunModel);
  const optimization = mountOptimization($, context, () => {
    $("create-error").hidden = true;
    if (checkedModel) createButton.disabled = !optimization.valid();
  });
  async function checkModel(delay = false) {
    const sequence = ++checkSequence;
    const invalid = picker.validate();
    const model = picker.value();
    const gpuNum = $("create-gpus").valueAsNumber;
    const message = $("model-check");
    checkedModel = null;
    createButton.disabled = true;
    createButton.textContent = "\u63D0\u4EA4\u4EFB\u52A1";
    $("create-error").hidden = true;
    message.hidden = false;
    message.dataset.state = "";
    if (optimization.blocked()) {
      message.hidden = true;
      return;
    }
    if (invalid) {
      message.textContent = invalid;
      return;
    }
    if (!Number.isSafeInteger(gpuNum) || gpuNum < 1) {
      message.textContent = "GPU \u5F20\u6570\u8BF7\u586B\u5199\u6B63\u6574\u6570\u3002";
      return;
    }
    message.textContent = "\u6B63\u5728\u670D\u52A1\u5668\u4E0A\u68C0\u67E5\u6743\u91CD\u548C GPU\u2026";
    if (delay) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      if (sequence !== checkSequence) return;
    }
    try {
      const info = await request(preflightPath(model, gpuNum));
      if (sequence !== checkSequence) return;
      if (!info.ready || info.busy) throw new Error(info.reason || "\u5F53\u524D\u6CA1\u6709\u8DB3\u591F\u7684\u53EF\u7528 GPU\u3002");
      if (info.development_enabled === false) throw new Error("\u670D\u52A1\u5668\u5F53\u524D\u65E0\u6CD5\u8FD0\u884C AI \u81EA\u4E3B\u5F00\u53D1\uFF0C\u6682\u4E0D\u80FD\u63D0\u4EA4\u4EFB\u52A1\u3002\u542F\u7528\u540E\u8BF7\u91CD\u65B0\u68C0\u67E5\u3002");
      checkedModel = { model, gpuNum };
      message.dataset.state = "ready";
      const details = directoryDetails(model, info);
      message.textContent = details;
      message.hidden = !details;
      createButton.disabled = !optimization.valid();
    } catch (error) {
      if (sequence !== checkSequence) return;
      message.dataset.state = "error";
      message.textContent = error.message;
      createButton.textContent = "\u91CD\u65B0\u68C0\u67E5";
      createButton.disabled = false;
    }
  }
  function changeSelection(event) {
    optimization.clearConsent();
    void checkModel(event.type === "input");
  }
  $("create-model").addEventListener("change", changeSelection);
  modelPath.addEventListener("input", changeSelection);
  $("create-gpus").addEventListener("input", changeSelection);
  async function openCreate(modelId) {
    if (archive || !settings().configured) return;
    if (settings().agent?.engine === "agh" && !settings().agent.ready) return context.openAgent();
    if ($("new-run").disabled || $("create-dialog").open) return;
    canvas?.close();
    const sequence = ++checkSequence;
    const current = () => !signal.aborted && sequence === checkSequence && $("create-dialog").open;
    checkedModel = null;
    optimization.reset();
    $("create-gpus").disabled = true;
    createButton.disabled = true;
    createButton.textContent = "\u63D0\u4EA4\u4EFB\u52A1";
    $("model-check").hidden = true;
    $("create-error").hidden = true;
    $("create-dialog").showModal();
    await picker.load(request, current, modelId);
    if (!current()) return;
    $("create-gpus").disabled = false;
    await checkModel();
  }
  $("cancel-create").addEventListener("click", () => $("create-dialog").close());
  $("create-dialog").addEventListener("cancel", (event) => {
    if ($("cancel-create").disabled) event.preventDefault();
  });
  $("create-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!$("create-dialog").open || createButton.disabled || $("create-model").disabled || $("create-gpus").disabled) return;
    const payload = Object.fromEntries(new FormData(event.currentTarget));
    payload.model = picker.value();
    payload.gpu_num = Number(payload.gpu_num);
    if (!checkedModel || checkedModel.model !== payload.model || checkedModel.gpuNum !== payload.gpu_num) {
      await checkModel();
      return;
    }
    if (!optimization.valid()) return;
    Object.assign(payload, optimization.payload());
    const controls = [createButton, $("create-model"), $("create-gpus"), $("cancel-create"), $("new-run"), optimization.fields];
    if (!modelPath.disabled) controls.push(modelPath);
    for (const control of controls) control.disabled = true;
    $("create-error").hidden = true;
    let created;
    try {
      const selection = JSON.stringify([settings().revision, payload]);
      if (state2.createKey?.selection !== selection) state2.createKey = { selection, key: crypto.randomUUID() };
      created = await post(api, payload, state2.createKey.key);
    } catch (error) {
      if (signal.aborted) return;
      if (!$("create-dialog").open) {
        notice();
        optimization.clearConsent();
        $("create-dialog").showModal();
      }
      $("create-error").textContent = error.message;
      $("create-error").hidden = false;
      return;
    } finally {
      for (const control of controls) control.disabled = false;
      if (checkedModel) createButton.disabled = !optimization.valid();
    }
    state2.createKey = null;
    $("create-dialog").close();
    await refresh(created.run_id);
    if (isVisible() && !signal.aborted && state2.id === created.run_id) canvas?.inspect("stage");
    notice("\u4EFB\u52A1\u5DF2\u521B\u5EFA\u3002");
  });
  $("start-stage").addEventListener("click", startStage);
  async function startStage() {
    const button = $("start-stage");
    if (signal.aborted || !isVisible() || !state2.run || button.disabled) return;
    const id = state2.id;
    const start = nextStart(state2.run);
    if (!start) return;
    if (start.setup) return context.openAgent();
    let body = start.body;
    if (start.mechanismReview) {
      const finding = window.prompt(translate(button, "\u8BF7\u586B\u5199\u4F60\u5728\u4E24\u4EFD\u8FFD\u8E2A\u4E2D\u6838\u5BF9\u7684\u76EE\u6807\u7B97\u5B50\u3001\u8017\u65F6\u53D8\u5316\u548C\u7ED3\u8BBA\u3002"));
      if (finding === null) return;
      if (finding.trim().length < 10) {
        notice("\u8BF7\u586B\u5199\u81F3\u5C11 10 \u4E2A\u5B57\u7B26\u7684\u673A\u5236\u6838\u5BF9\u7ED3\u8BBA\u3002", true);
        return;
      }
      body = { ...body, finding: finding.trim() };
    }
    button.disabled = true;
    if (canvas) canvas.start.disabled = true;
    try {
      const result = await post(endpoint(id, start.url), body);
      if (result.status === "needs_human") throw new Error(result.reason || "\u6062\u590D\u68C0\u67E5\u672A\u901A\u8FC7\uFF0C\u8BF7\u6838\u5BF9\u4E2D\u65AD\u73B0\u573A\u3002");
      await refresh();
      notice(start.url === "/pause" ? result.status === "pausing" ? "\u5DF2\u8BF7\u6C42\u6682\u505C\uFF0C\u7B49\u5F85\u5F53\u524D\u6D4B\u91CF\u4FDD\u5B58\u3002" : "\u4EFB\u52A1\u5DF2\u6682\u505C\u3002" : start.url === "/resume" ? "\u5DF2\u63D0\u4EA4\u7EED\u8DD1\u8BF7\u6C42\u3002" : start.mechanismReview ? "S5 \u5DF2\u767B\u8BB0\u3002" : "PAA \u5DF2\u6536\u5230\u9636\u6BB5\u542F\u52A8\u8BF7\u6C42\u3002");
    } catch (error) {
      notice(error.message, true);
    } finally {
      button.disabled = false;
      if (canvas) canvas.start.disabled = false;
    }
  }
  $("review-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (signal.aborted || !isVisible() || readOnlyReason() || !fresh || reportError || state2.run?.task_managed || state2.run?.required_action !== "accept_baseline") return;
    const id = state2.id;
    const selectionVersion = state2.selectionVersion;
    const isCurrent = () => state2.id === id && state2.selectionVersion === selectionVersion;
    const form = event.currentTarget;
    const input = new FormData(form);
    const decision = input.get("decision");
    const criteria = input.get("criteria").trim();
    const digest = state2.report?.evidence?.baseline_performance?.aa_sha256;
    if (!digest || !criteria || !decisionNames[decision]) {
      notice("\u8BF7\u9009\u62E9\u51B3\u5B9A\u5E76\u586B\u5199\u9A8C\u6536\u53E3\u5F84\u3002", true);
      return;
    }
    const button = event.submitter;
    button.disabled = true;
    try {
      await post(endpoint(id, "/s1/review"), {
        decision,
        criteria,
        aa_sha256: digest,
        confirmation: "\u901A\u8FC7\u63A7\u5236\u53F0\u63D0\u4EA4\uFF1A" + decisionNames[decision] + "\u3002"
      });
      if (!isCurrent()) {
        notice(`\u4EFB\u52A1 ${id} \u7684\u9A8C\u6536\u51B3\u5B9A\u5DF2\u63D0\u4EA4\u3002`);
        return;
      }
      form.reset();
      await refresh();
      if (isCurrent()) notice("\u9A8C\u6536\u51B3\u5B9A\u5DF2\u63D0\u4EA4\u3002");
    } catch (error) {
      notice(isCurrent() ? error.message : `\u4EFB\u52A1 ${id}\uFF1A${error.message}`, true);
    } finally {
      button.disabled = false;
    }
  });
  function leave() {
    stopSync();
    listGeneration++;
    fresh = false;
    automation.clear();
    state2.selectionVersion++;
    pendingList = void 0;
    checkSequence++;
    for (const dialog of root.querySelectorAll("dialog[open]")) dialog.close();
  }
  signal.addEventListener("abort", leave, { once: true });
  function show(link) {
    if (link) switchRelease(link.release);
    state2.selectionVersion++;
    showEntry();
    if (canvas && state2.run) renderRun(state2.run);
    void refresh(link?.id);
  }
  function wake() {
    if (document.hidden || !isVisible() || syncing || runtimeFailed || signal.aborted) return;
    if (state2.id || pendingList) void sync(pendingList || { force: true });
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return wake();
    stopSync();
  }, { signal });
  for (const event of ["focus", "pageshow", "online"]) window.addEventListener(event, wake, { signal });
  show.reload = (checkTarget, preferredId) => sync({ list: true, preferredId, checkTarget });
  show.create = (model) => {
    if (archive) {
      switchRelease("");
      void refresh();
    }
    return openCreate(model);
  };
  show.leave = leave;
  return show;
}

// src/server-view.html
var server_view_default2 = '<section class="server-view">\n  <header class="page-head">\n    <div>\n      <h1>\u624B\u52A8\u914D\u7F6E</h1>\n      <p class="muted">\u4EC5\u7528\u4E8E\u5DF2\u6709\u5B9E\u9A8C\u73AF\u5883\u3002\u52A9\u624B\u8D26\u6237\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883\u300D\u4E2D\u5355\u72EC\u7BA1\u7406\u3002</p>\n    </div>\n    <button class="secondary" data-action="reload">\n      <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M20 9a8 8 0 1 0-.3 7M20 4v5h-5"/></svg>\n      <span>\u91CD\u65B0\u52A0\u8F7D\u914D\u7F6E</span>\n    </button>\n  </header>\n  <div class="studio-split">\n    <section class="studio-scene">\n      <div class="server-current">\n        <span>\u5F53\u524D\u751F\u6548</span>\n        <h2 data-active></h2>\n        <p class="muted" data-root></p>\n      </div>\n      <svg class="studio-art server-wiring" viewBox="0 0 680 510" aria-hidden="true" text-anchor="middle">\n        <defs>\n          <pattern id="wire-grid" width="64" height="32" patternUnits="userSpaceOnUse">\n            <path d="M0 0L64 32M0 32L64 0" stroke="var(--grid-line)"/>\n          </pattern>\n          <radialGradient id="wire-fall"><stop stop-color="white"/><stop offset="1"/></radialGradient>\n          <mask id="wire-fade"><ellipse cx="340" cy="370" rx="390" ry="164" fill="url(#wire-fall)"/></mask>\n          <linearGradient id="wire-case" x2="1" y2="1"><stop stop-color="#4067a0"/><stop offset="1" stop-color="#10203d"/></linearGradient>\n          <g id="wire-layer">\n            <path d="M-68 0v17l68 30 68-30V0" fill="#192f54" stroke="#81a9d9"/>\n            <path d="M0 -30 68 0 0 30 -68 0Z" fill="url(#wire-case)" stroke="#99bbdf"/>\n            <path d="M-59 11l31 14m49 2 38-17" stroke="currentColor" stroke-width="3"/>\n          </g>\n          <g id="wire-stack">\n            <ellipse cy="48" rx="89" ry="34" stroke="currentColor" fill="var(--glow)"/>\n            <ellipse cy="48" rx="76" ry="27" stroke="currentColor" fill="none" opacity=".45"/>\n            <use href="#wire-layer" y="14"/>\n            <use href="#wire-layer" y="-10"/>\n          </g>\n          <path id="wire-line" d="M0 0h34l32 98h34" fill="none"/>\n        </defs>\n        <g transform="translate(120 279)" data-state="passed">\n          <use href="#wire-stack"/>\n          <path class="wire-icon" transform="translate(-18 -84) scale(1.5)" d="M2 4h20v16H2zM6 9l3 3-3 3m6 0h5"/>\n          <text y="110">AGH \u4E3B\u673A</text>\n          <text y="137">\u672C\u673A</text>\n        </g>\n        <g transform="translate(340 181)" data-node="connect">\n          <g transform="translate(-159 106) scale(1 -1)">\n            <use class="wire-base" href="#wire-line"/>\n            <use class="wire-stream" href="#wire-line"/>\n          </g>\n          <use href="#wire-stack"/>\n          <path class="wire-icon" transform="translate(-18 -84) scale(1.5)" d="M4 4h16v16H4zM8 9h8M8 13h5M8 17h3"/>\n          <text y="110" data-route></text>\n          <text y="137" data-state-label></text>\n        </g>\n        <g transform="translate(560 279)" data-node="check">\n          <g transform="translate(-159 -90)">\n            <use class="wire-base" href="#wire-line"/>\n            <use class="wire-stream" href="#wire-line"/>\n          </g>\n          <use href="#wire-stack"/>\n          <use href="#wire-layer" y="-34"/>\n          <path class="wire-icon" transform="translate(-18 -106) scale(1.5)" d="M3 3h18v7H3zM3 14h18v7H3zM6 7h1m-1 10h1"/>\n          <text y="110">\u5B9E\u9A8C\u73AF\u5883</text>\n          <text y="137" data-state-label></text>\n        </g>\n      </svg>\n      <p class="muted">\u6D4B\u8BD5\u548C\u68C0\u67E5\u53EA\u9488\u5BF9\u8349\u7A3F\uFF0C\u4FDD\u5B58\u540E\u624D\u5207\u6362\u73AF\u5883\u3002</p>\n    </section>\n    <aside class="studio-pane">\n      <div class="server-row" data-feedback hidden>\n        <p role="status"></p>\n        <button class="secondary" data-action="gpu" hidden>\u67E5\u770B GPU \u8D44\u6E90</button>\n      </div>\n      <fieldset class="server-editor">\n        <div class="server-row">\n          <button class="text-button" data-action="back" aria-label="\u8FD4\u56DE\u8FDE\u63A5\u65B9\u5F0F" hidden>\n            <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="m15 6-6 6 6 6"/></svg>\n          </button>\n          <h2 tabindex="-1">\u8FDE\u63A5\u65B9\u5F0F</h2>\n          <span class="studio-badge" data-draft></span>\n        </div>\n        <div class="server-step" data-summary>\n          <fieldset class="server-modes" aria-label="\u8FDE\u63A5\u65B9\u5F0F">\n            <label><input type="radio" name="server-mode" value="ssh"> \u8FDC\u7A0B SSH</label>\n            <label><input type="radio" name="server-mode" value="inherit"> \u7EE7\u627F\u542F\u52A8\u73AF\u5883</label>\n          </fieldset>\n          <p class="muted" data-inherit hidden>\u4FDD\u5B58\u5C06\u79FB\u9664\u5DE5\u4F5C\u53F0\u7684 SSH \u914D\u7F6E\uFF0C\u6062\u590D AGH \u542F\u52A8\u65F6\u7684 PAA \u73AF\u5883\u53D8\u91CF\u3002\u82E5\u542F\u52A8\u73AF\u5883\u672A\u6307\u5B9A SSH\uFF0C\u5C06\u4F7F\u7528\u672C\u673A\u73AF\u5883\u3002\u6B64\u5904\u4E0D\u80FD\u6307\u5B9A\u672C\u5730\u6267\u884C\u547D\u4EE4\u3002</p>\n          <div data-ssh>\n            <button class="server-link" data-action="login">\n              <span class="server-tile" aria-hidden="true">01</span>\n              <span><strong>SSH \u767B\u5F55</strong><span data-target></span></span>\n              <small data-state-label></small>\n              <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>\n            </button>\n            <button class="server-link" data-action="remote">\n              <span class="server-tile" aria-hidden="true">02</span>\n              <span><strong>\u8FDC\u7A0B\u5B9E\u9A8C\u73AF\u5883</strong><span data-target></span></span>\n              <small data-state-label></small>\n              <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>\n            </button>\n            <p class="muted">\u79C1\u94A5\u53EA\u586B\u5199 AGH \u4E3B\u673A\u4E0A\u7684\u8DEF\u5F84\u3002\u5B9E\u9A8C\u9A71\u52A8\u3001\u7AD9\u70B9\u914D\u7F6E\u3001S0 \u548C\u4EFB\u52A1\u6839\u76EE\u5F55\u4F7F\u7528\u670D\u52A1\u5668\u7EDD\u5BF9\u8DEF\u5F84\u3002</p>\n            <button class="secondary" data-action="continue">\n              <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M14 2 4 14h7l-1 8 10-12h-7z"/></svg>\n              <span></span>\n            </button>\n          </div>\n          <p class="muted" data-opencode></p>\n          <footer>\n            <p class="muted">\u5207\u6362\u524D\u8BF7\u5148\u7ED3\u675F\u6B63\u5728\u8FD0\u884C\u7684\u4EFB\u52A1\u3002\u6D4B\u8BD5\u548C\u68C0\u67E5\u4E0D\u4F1A\u4FDD\u5B58\u4FEE\u6539\u3002</p>\n            <p class="server-limit" data-warning hidden>\u68C0\u67E5\u672A\u901A\u8FC7\u3002\u4FDD\u5B58\u914D\u7F6E\u4E0D\u4F1A\u89E3\u51B3\u68C0\u67E5\u4E2D\u53D1\u73B0\u7684\u95EE\u9898\u3002</p>\n            <div class="server-row">\n              <button class="text-button" data-action="discard">\u653E\u5F03\u4FEE\u6539</button>\n              <button class="primary" data-action="save">\n                <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="m4 12 5 5L20 6"/></svg>\n                <span>\u4FDD\u5B58\u914D\u7F6E</span>\n              </button>\n            </div>\n          </footer>\n        </div>\n        <div class="server-step" data-step="login" hidden>\n          <p class="muted" data-ssh-help></p>\n          <fieldset class="server-fields server-login">\n            <label class="field server-wide">\u4E3B\u673A\u5730\u5740\u6216 SSH \u522B\u540D<input name="host" required pattern="\\S+" autocomplete="off" autocapitalize="off" spellcheck="false"></label>\n            <label class="field">\u7528\u6237\u540D\uFF08\u9009\u586B\uFF09<input name="user" placeholder="\u4F7F\u7528 SSH \u9ED8\u8BA4\u7528\u6237" autocomplete="off" autocapitalize="off" spellcheck="false"></label>\n            <label class="field">\u7AEF\u53E3<input name="port" type="number" min="1" max="65535" required></label>\n            <label class="field server-wide">\u79C1\u94A5\u8DEF\u5F84\uFF08\u9009\u586B\uFF09<input name="key" autocomplete="off" autocapitalize="off" spellcheck="false"></label>\n          </fieldset>\n          <p class="muted">\u53EA\u586B\u5199 AGH \u4E3B\u673A\u4E0A\u7684\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4E0D\u4E0A\u4F20\u79C1\u94A5\u3002\u4E0D\u8981\u7C98\u8D34\u5BC6\u7801\u6216\u5BC6\u94A5\u5185\u5BB9\u3002\u7559\u7A7A\u65F6\u4F7F\u7528\u9ED8\u8BA4 SSH \u914D\u7F6E\u6216 SSH Agent\u3002</p>\n          <div data-connect role="status"></div>\n        </div>\n        <div class="server-step" data-step="remote" hidden>\n          <p class="muted">\u4F7F\u7528\u8FDC\u7A0B Linux \u670D\u52A1\u5668\u4E0A\u4EE5 / \u5F00\u5934\u7684\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4E0D\u652F\u6301 ~ \u6216\u73AF\u5883\u53D8\u91CF\u3002</p>\n          <fieldset class="server-fields">\n            <label class="field">\u5B9E\u9A8C\u9A71\u52A8\u5165\u53E3<input name="driver" required pattern="/.*/source-override-code/bin/run\\.py|/source-override-code/bin/run\\.py" title="\u8BF7\u8F93\u5165\u4EE5 /source-override-code/bin/run.py \u7ED3\u5C3E\u7684\u7EDD\u5BF9\u8DEF\u5F84" autocomplete="off" autocapitalize="off" spellcheck="false"></label>\n            <label class="field">\u7AD9\u70B9\u914D\u7F6E\u6587\u4EF6<input name="site" required pattern="/.+" title="\u8BF7\u8F93\u5165\u8FDC\u7A0B\u7EDD\u5BF9\u8DEF\u5F84" autocomplete="off" autocapitalize="off" spellcheck="false"></label>\n            <label class="field">\u53C2\u8003\u5B9E\u9A8C\u76EE\u5F55\uFF08\u5DF2\u5C01\u5B58 S0\uFF09<input name="reference" required pattern="/.+" title="\u8BF7\u8F93\u5165\u8FDC\u7A0B\u7EDD\u5BF9\u8DEF\u5F84" autocomplete="off" autocapitalize="off" spellcheck="false"></label>\n            <label class="field">\u4EFB\u52A1\u6839\u76EE\u5F55\uFF08\u53EF\u5199\uFF09<input name="runs" required pattern="/.+" title="\u8BF7\u8F93\u5165\u8FDC\u7A0B\u7EDD\u5BF9\u8DEF\u5F84" autocomplete="off" autocapitalize="off" spellcheck="false"></label>\n          </fieldset>\n          <details>\n            <summary>\u8FDC\u7A0B\u73AF\u5883\u8981\u6C42</summary>\n            <p class="muted">\u8FDC\u7AEF\u9700\u9884\u88C5 Linux\u3001Python 3.12\u3001Git\u3001NVIDIA \u9A71\u52A8\u3001CUDA\u3001PyTorch\u3001SGLang \u6E90\u7801\u548C Nsight Systems\uFF0C\u5E76\u51C6\u5907\u4E24\u5957\u5B9E\u9A8C\u9A71\u52A8\u3001\u6A21\u578B\u6743\u91CD\u3001\u5206\u8BCD\u5668\u4E0E\u8BC4\u6D4B\u6570\u636E\u3002\u8BF7\u4FDD\u7559 PAA \u968F\u9644\u7684\u516C\u5F00\u7ECF\u9A8C\u76EE\u5F55\uFF0CL3 \u4F1A\u79BB\u7EBF\u68C0\u7D22\u5176\u4E2D\u7684\u7ECF\u9A8C\u4EE5\u751F\u6210\u5019\u9009\u65B9\u6848\u3002</p>\n            <p class="server-limit">OpenCode \u5728 SSH \u4E0A\u4EC5\u652F\u6301\u590D\u6838\u3002\u65B0\u5EFA\u6DF1\u5EA6\u4F18\u5316\u5B9E\u9A8C\u8BF7\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883\u300D\u521D\u59CB\u5316\u6258\u7BA1 SSH \u5DE5\u4F5C\u533A\u3001\u542F\u7528 L3 \u5E76\u914D\u7F6E AGH \u6A21\u578B\u3002</p>\n          </details>\n          <div data-check role="status"></div>\n        </div>\n        <footer class="server-row server-actions" hidden>\n          <button class="text-button" data-action="draft">\u4FDD\u7559\u8349\u7A3F</button>\n          <button class="primary" data-action="connect">\u6D4B\u8BD5\u8FDE\u63A5</button>\n          <button class="primary" data-action="check">\u68C0\u67E5\u73AF\u5883</button>\n          <button class="secondary" data-action="next" hidden>\u4E0B\u4E00\u6B65</button>\n        </footer>\n      </fieldset>\n    </aside>\n  </div>\n</section>\n';

// src/local-path.js
function validPosixPath(value) {
  return typeof value === "string" && value.startsWith("/") && value.length > 1 && value.length <= 512 && !/[\\\p{Cc}]|\/\/|\/\.{1,2}(?:\/|$)/u.test(value);
}
var device = /^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i;
function validDrivePath(value, directory = false) {
  if (typeof value !== "string" || !/^[a-zA-Z]:[\\/]/.test(value) || /[\p{Cc}\p{Cs}\p{Bidi_Control}\p{Zl}\p{Zp}<>"|?*]/u.test(value)) return false;
  if (directory && value.length === 3) return true;
  const tail = directory ? value.slice(3).replace(/[\\/]$/, "") : value.slice(3);
  return tail.split(/[\\/]/).every((part) => part && part.length <= 255 && !/[:]|[. ]$/.test(part) && !device.test(part));
}
function validKeyPath(value, hostPlatform) {
  return typeof value === "string" && !value.includes("PRIVATE KEY-----") && (hostPlatform === "win32" ? value.length <= 512 && validDrivePath(value) : validPosixPath(value));
}
function keyHint(hostPlatform) {
  return hostPlatform === "win32" ? {
    placeholder: "C:\\Users\\user\\.ssh\\id_ed25519",
    title: "\u8BF7\u8F93\u5165 Windows \u4E3B\u673A\u4E0A\u7684\u5B8C\u6574\u76D8\u7B26\u8DEF\u5F84\uFF0C\u4E0D\u652F\u6301\u76F8\u5BF9\u8DEF\u5F84\u3001\u7F51\u7EDC\u5171\u4EAB\u6216\u8BBE\u5907\u540D\u3002",
    help: "\u8BF7\u5728 Windows \u4E3B\u673A\u5B89\u88C5 OpenSSH \u5BA2\u6237\u7AEF\u3002\u7528\u8FD0\u884C AGH \u7684\u8D26\u6237\u6838\u5BF9 Linux \u670D\u52A1\u5668\u6307\u7EB9\uFF0C\u5199\u5165 %USERPROFILE%\\.ssh\\known_hosts\uFF0C\u786E\u4FDD\u53EF\u514D\u4EA4\u4E92\u767B\u5F55\u3002"
  } : {
    placeholder: "/home/user/.ssh/id_ed25519",
    title: "\u8BF7\u8F93\u5165 AGH \u4E3B\u673A\u4E0A\u4EE5 / \u5F00\u5934\u7684\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4E0D\u542B\u53CD\u659C\u7EBF\u3001\u91CD\u590D\u5206\u9694\u7B26\u6216\u76F8\u5BF9\u8DEF\u5F84\u6BB5\u3002",
    help: "\u8BF7\u5728 AGH \u4E3B\u673A\u4E0A\u7528\u8FD0\u884C AGH \u7684\u8D26\u6237\u6838\u5BF9 Linux \u670D\u52A1\u5668\u6307\u7EB9\uFF0C\u5199\u5165 ~/.ssh/known_hosts\uFF0C\u786E\u4FDD\u53EF\u514D\u4EA4\u4E92\u767B\u5F55\u3002"
  };
}
function keyError(value, hostPlatform) {
  if (!value || validKeyPath(value, hostPlatform)) return "";
  if (value.includes("PRIVATE KEY-----")) return "\u8BF7\u53EA\u586B\u5199\u79C1\u94A5\u6587\u4EF6\u8DEF\u5F84\uFF0C\u4E0D\u8981\u7C98\u8D34\u79C1\u94A5\u3002";
  if (value.length > 512) return "\u79C1\u94A5\u8DEF\u5F84\u4E0D\u80FD\u8D85\u8FC7 512 \u4E2A\u5B57\u7B26\u3002";
  return keyHint(hostPlatform).title;
}

// src/opencode-client.js
async function aiAction(request, action2, value = "") {
  const path = `/ai/${action2}`;
  const body = {};
  if (action2 !== "remove" && (value || action2 === "save")) {
    const input = value.trim();
    if (!/^sk-[A-Za-z0-9_-]{12,256}$/.test(input)) throw Error("\u8BF7\u586B\u5199\u6709\u6548\u7684 DeepSeek API Key\uFF08\u4EE5 sk- \u5F00\u5934\uFF09\u3002");
    if (!globalThis.crypto?.subtle) throw Error("\u8BF7\u901A\u8FC7 HTTPS \u6216 localhost \u8BBF\u95EE AGH \u540E\u518D\u63D0\u4EA4\u5BC6\u94A5\u3002");
    const { token, key } = await request("/ai/key");
    const cipher = await crypto.subtle.importKey("raw", Uint8Array.from(atob(key), (c) => c.charCodeAt(0)), "AES-GCM", false, ["encrypt"]);
    const encoder = new TextEncoder();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const bytes = encoder.encode(input);
    try {
      const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(`paa:${path}:${token}`) }, cipher, bytes);
      body.token = token;
      body.payload = btoa(String.fromCharCode(...iv, ...new Uint8Array(encrypted)));
    } finally {
      bytes.fill(0);
    }
  }
  return request(path, { method: "POST", body });
}

// src/opencode-view.js
function aiStatus(config) {
  const agent = config?.agent;
  if (agent?.engine === "agh") {
    if (!agent.owner) return "AGH \u6A21\u578B \xB7 \u4EC5\u6240\u6709\u8005\u53EF\u7528";
    if (!agent.ready) return "AGH \u6A21\u578B \xB7 \u5F85\u914D\u7F6E";
    return `AGH \u6A21\u578B\u5DF2\u4FDD\u5B58 \xB7 ${agent.route} / ${agent.model}`;
  }
  const ai = config?.ai;
  if (!ai) return config?.opencode ? "\u68C0\u6D4B\u5230\u5916\u90E8 OpenCode" : "\u6258\u7BA1 OpenCode \u72B6\u6001\u672A\u77E5";
  return `\u6258\u7BA1 OpenCode ${ai.version} ${ai.installed ? "\u5DF2\u5B89\u88C5" : "\u5F85\u5B89\u88C5"} \xB7 DeepSeek \u5BC6\u94A5${ai.saved ? "\u5DF2\u4FDD\u5B58" : "\u672A\u4FDD\u5B58"}${ai.external ? " \xB7 \u68C0\u6D4B\u5230\u5916\u90E8 OpenCode" : ""}`;
}
function mountAI(panel, ctx, { refresh, saved }) {
  const find = (selector) => panel.querySelector(selector);
  const controls = find("fieldset"), input = find("input[type=password]"), feedback = find("[data-message]");
  const engine = find("[data-engine]"), managed = find("[data-managed-ai]"), legacy = find("[data-legacy]");
  const picker = find("#agent-picker"), model = find("[data-agent-model]"), info = find("#agent-info");
  const reload = find("[data-agent-refresh]"), probe = find("[data-agent-test]"), pin = find("[data-agent-save]");
  const test = find("[data-test]"), save = find("[data-save]"), remove = find("[data-remove]");
  const { signal } = ctx;
  let pending2 = false, visit = 0;
  let active2, catalog3, choice, models = [];
  function notify(message = "", error = false) {
    feedback.textContent = message;
    feedback.dataset.error = String(error);
    feedback.hidden = !message;
  }
  function buttons() {
    const saved2 = ctx.settings()?.ai?.saved;
    const entered = Boolean(input.value.trim());
    test.disabled = !entered && !saved2;
    save.disabled = !entered;
    remove.hidden = !saved2;
  }
  function describe(message, error = false) {
    info.textContent = message;
    info.dataset.error = String(error);
    info.hidden = !message;
  }
  function clearModels() {
    catalog3 = void 0;
    models = [];
    model.replaceChildren();
    model.disabled = probe.disabled = pin.disabled = true;
    describe("");
  }
  function showModel() {
    const item = models[model.value];
    probe.disabled = pin.disabled = !item || Boolean(item.unavailable);
    if (!item) {
      if (choice) describe("\u6240\u9009\u6A21\u578B\u5DF2\u4E0D\u5728 AGH \u5217\u8868\u4E2D\u3002\u8BF7\u6062\u590D\u539F\u914D\u7F6E\u5E76\u5237\u65B0\uFF0C\u6216\u9009\u62E9\u5176\u4ED6\u6A21\u578B\u540E\u6D4B\u8BD5\u5E76\u4FDD\u5B58\u3002", true);
      else if (!models.length) describe("AGH \u4E2D\u6CA1\u6709\u6A21\u578B\u3002\u8BF7\u5148\u5728 AGH \u4E2D\u914D\u7F6E\u6A21\u578B\u8D26\u6237\uFF0C\u518D\u5237\u65B0\u5217\u8868\u3002", true);
      else describe("AGH \u672A\u6307\u5B9A\u9ED8\u8BA4\u6A21\u578B\uFF0C\u8BF7\u9009\u62E9\u8981\u4F7F\u7528\u7684\u7EBF\u8DEF\u548C\u6A21\u578B\u3002");
      return;
    }
    if (item.unavailable) {
      describe(`\u7EBF\u8DEF ${item.route} \u7684\u6A21\u578B ${item.model} \u4E0D\u53EF\u7528\u3002\u8BF7\u5728 AGH \u4E2D\u8865\u5145\u51ED\u636E\u540E\u5237\u65B0\uFF0C\u6216\u9009\u62E9\u5176\u4ED6\u6A21\u578B\u3002`, true);
      return;
    }
    describe(`\u7EBF\u8DEF ${item.route} \xB7 \u6A21\u578B ${item.model}`);
    if (item.contextWindow) info.append(" \xB7 ", `\u4E0A\u4E0B\u6587 ${formatNumber(info, item.contextWindow)} tokens`);
    if (item.maxOutputTokens) info.append(" \xB7 ", `\u6700\u5927\u8F93\u51FA ${formatNumber(info, item.maxOutputTokens)} tokens`);
  }
  async function loadModels() {
    clearModels();
    const request = { revision: ctx.settings().revision };
    catalog3 = request;
    const current = () => catalog3 === request && !signal.aborted && ctx.isVisible() && request.revision === ctx.settings().revision;
    reload.disabled = true;
    model.add(new Option("\u6B63\u5728\u8BFB\u53D6 AGH \u6A21\u578B\u2026", ""));
    try {
      const data = await ctx.request("/agent/models");
      if (!current()) return;
      models = data.models;
      const index = models.findIndex((item) => choice ? item.route === choice.route && item.model === choice.model : item.default);
      const options = models.map((item, i) => {
        const label2 = [item.default && "\u9ED8\u8BA4", `${item.route} / ${item.model}`, item.unavailable && "\u4E0D\u53EF\u7528\uFF08\u7F3A\u5C11\u51ED\u636E\uFF09"];
        const option = new Option(label2.filter(Boolean).join(" \xB7 "), String(i));
        if (!item.default && !item.unavailable) option.translate = false;
        option.disabled = Boolean(item.unavailable);
        return option;
      });
      if (index < 0) {
        const missing = choice ? `\u5DF2\u79FB\u9664 \xB7 ${choice.route} / ${choice.model}` : models.length ? "\u8BF7\u9009\u62E9 AGH \u6A21\u578B" : "\u6682\u65E0\u6A21\u578B";
        const option = new Option(missing, "");
        option.disabled = true;
        options.unshift(option);
      }
      model.replaceChildren(...options);
      model.value = index < 0 ? "" : String(index);
      model.disabled = !models.length;
      showModel();
    } catch (error) {
      if (!current()) return;
      model.replaceChildren(new Option("\u65E0\u6CD5\u8BFB\u53D6\u6A21\u578B\u5217\u8868", ""));
      describe(`${error.message} \u8BF7\u786E\u8BA4 AGH \u652F\u6301\u540E\u53F0\u6A21\u578B\u8C03\u7528\u4E14\u5DF2\u4FE1\u4EFB\u6B64\u63D2\u4EF6\uFF0C\u518D\u5237\u65B0\u5217\u8868\u3002`, true);
    } finally {
      if (current()) reload.disabled = false;
    }
  }
  function selection(config) {
    const compatibility = engine.value === "opencode";
    picker.hidden = managed.hidden = compatibility;
    picker.disabled = managed.disabled = compatibility || config.agent?.owner !== true;
    if (managed.disabled) {
      if (catalog3) clearModels();
    } else if (ctx.isVisible() && !controls.closest("[hidden]") && catalog3?.revision !== config.revision) void loadModels();
    find("[data-owner-note]").hidden = config.agent?.owner === true;
    find("[data-legacy-default]").hidden = !config.agent?.owner || !config.agent.legacyDefault;
    find("[data-compatibility]").hidden = !compatibility;
    const switched = !config.agent || config.agent.engine === "opencode";
    find("[data-switch]").hidden = switched;
    legacy.hidden = legacy.disabled = !compatibility || !switched;
    if (legacy.hidden) input.value = "";
    buttons();
  }
  function sync(config, locked) {
    find("[data-ai-status]").textContent = aiStatus(config);
    input.placeholder = config.ai?.saved ? "\u7559\u7A7A\u6D4B\u8BD5\u5DF2\u4FDD\u5B58\u7684\u5BC6\u94A5\uFF0C\u8F93\u5165\u65B0\u5BC6\u94A5\u53EF\u66FF\u6362" : "\u8F93\u5165 DeepSeek API Key";
    controls.disabled = pending2 || locked;
    const agent = config.agent;
    find("[data-engine-choice]").hidden = !agent;
    if (!active2 || ["engine", "route", "model", "owner"].some((name) => agent?.[name] !== active2[name])) {
      active2 = agent || {};
      engine.value = agent?.engine || "opencode";
      choice = agent?.owner && agent.route && agent.model ? agent : void 0;
      clearModels();
      notify();
    }
    selection(config);
  }
  async function configure(action2) {
    if (controls.disabled || signal.aborted || !ctx.isVisible()) return;
    const config = ctx.settings();
    const body = { engine: engine.value };
    const agh = body.engine === "agh";
    if (agh) {
      const item = models[model.value];
      if (managed.disabled || !item || item.unavailable) return;
      body.route = item.route;
      body.model = item.model;
    } else if (action2 !== "save" || find("[data-switch]").hidden) return;
    const ticket = visit;
    const current = () => !signal.aborted && ticket === visit && config.revision === ctx.settings().revision;
    pending2 = true;
    notify(agh ? `\u6B63\u5728\u7B49\u5F85\u6388\u6743\u5E76\u6D4B\u8BD5 ${body.route} / ${body.model}\u2026` : "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u5207\u6362\u5230 OpenCode\u2026");
    refresh();
    try {
      const { settings, tested } = await ctx.request(`/agent/${action2}`, { method: "POST", body });
      if (!current()) return;
      if (agh && tested !== true) throw Error("\u672A\u6536\u5230\u6A21\u578B\u6D4B\u8BD5\u7ED3\u679C\uFF0C\u8BF7\u91CD\u8BD5\u3002");
      if (action2 === "test") {
        if (settings?.revision !== config.revision) throw Error("\u914D\u7F6E\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u52A0\u8F7D\u540E\u518D\u6D4B\u8BD5\u3002");
        notify("\u6A21\u578B\u8C03\u7528\u6D4B\u8BD5\u901A\u8FC7\u3002\u672C\u6B21\u6D4B\u8BD5\u672A\u4FDD\u5B58\u914D\u7F6E\u3002");
      } else {
        if (settings?.agent?.engine !== body.engine || agh && (!settings.agent.ready || settings.agent.route !== body.route || settings.agent.model !== body.model)) {
          throw Error("\u672A\u786E\u8BA4\u52A9\u624B\u914D\u7F6E\u5DF2\u751F\u6548\uFF0C\u8BF7\u91CD\u65B0\u52A0\u8F7D\u914D\u7F6E\u3002");
        }
        saved(settings);
        active2 = null;
        sync(settings, false);
        notify(agh ? "\u6A21\u578B\u8C03\u7528\u6D4B\u8BD5\u901A\u8FC7\uFF0C\u5DF2\u4FDD\u5B58 AGH \u7EBF\u8DEF\u548C\u6A21\u578B\u3002" : "\u5DF2\u5207\u6362\u5230 OpenCode \u517C\u5BB9\u6A21\u5F0F\u3002");
      }
    } catch (error) {
      if (current()) notify(error.message, true);
    } finally {
      pending2 = false;
      if (!signal.aborted) refresh();
    }
  }
  async function perform(action2) {
    if (controls.disabled || legacy.disabled || signal.aborted) return;
    const key = action2 === "remove" ? "" : input.value.trim();
    const ticket = visit;
    const request = (path, options) => {
      if (ticket !== visit) throw Error("\u5DF2\u79BB\u5F00\u670D\u52A1\u5668\u73AF\u5883\u3002");
      return ctx.request(path, options);
    };
    pending2 = true;
    notify(action2 === "remove" ? "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u6216\u79FB\u9664\u5BC6\u94A5\u2026" : "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u3001\u51C6\u5907 OpenCode \u5E76\u6D4B\u8BD5 DeepSeek \u8FDE\u63A5\u2026");
    refresh();
    try {
      const result = await aiAction(request, action2, key);
      if (signal.aborted || ticket !== visit) return;
      saved(result.settings);
      if (action2 !== "test") input.value = "";
      if (action2 === "remove") notify("\u5DF2\u79FB\u9664 DeepSeek \u5BC6\u94A5\uFF0C\u4FDD\u7559\u5DF2\u5B89\u88C5\u7684 OpenCode\u3002");
      else if (!result.tested) notify("\u672A\u6536\u5230\u8FDE\u63A5\u6D4B\u8BD5\u7ED3\u679C\uFF0C\u8BF7\u91CD\u65B0\u6D4B\u8BD5\u3002", true);
      else if (action2 === "save") notify("\u8FDE\u63A5\u6D4B\u8BD5\u901A\u8FC7\uFF0CDeepSeek \u5BC6\u94A5\u5DF2\u4FDD\u5B58\u3002");
      else notify(key ? "\u8FDE\u63A5\u6D4B\u8BD5\u901A\u8FC7\u3002\u672C\u6B21\u6D4B\u8BD5\u672A\u4FDD\u5B58\u5BC6\u94A5\u3002" : "\u5DF2\u4FDD\u5B58\u7684\u5BC6\u94A5\u8FDE\u63A5\u6D4B\u8BD5\u901A\u8FC7\u3002");
    } catch (error) {
      if (signal.aborted || ticket !== visit) return;
      if (error.status === 422 && action2 !== "remove") {
        const current = await ctx.request("/settings").catch(() => null);
        if (signal.aborted || ticket !== visit) return;
        if (current && current.revision === ctx.settings()?.revision) saved(current);
      }
      const reason = error.message;
      notify(!reason || key && reason.includes(key) ? "\u64CD\u4F5C\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u5BC6\u94A5\u6216\u7A0D\u540E\u91CD\u8BD5\u3002" : reason, true);
    } finally {
      pending2 = false;
      if (!signal.aborted) refresh();
    }
  }
  function leave() {
    visit++;
    clearModels();
    input.value = "";
    notify();
    buttons();
  }
  engine.addEventListener("change", () => {
    notify();
    selection(ctx.settings());
  }, { signal });
  reload.addEventListener("click", () => {
    notify();
    void loadModels();
  }, { signal });
  model.addEventListener("change", () => {
    choice = models[model.value];
    showModel();
    notify();
  }, { signal });
  probe.addEventListener("click", () => configure("test"), { signal });
  pin.addEventListener("click", () => configure("save"), { signal });
  find("[data-opencode-save]").addEventListener("click", () => configure("save"), { signal });
  input.addEventListener("input", () => {
    notify();
    buttons();
  }, { signal });
  test.addEventListener("click", () => perform("test"), { signal });
  save.addEventListener("click", () => perform("save"), { signal });
  remove.addEventListener("click", () => perform("remove"), { signal });
  signal.addEventListener("abort", leave, { once: true });
  return { sync, leave, get pending() {
    return pending2;
  } };
}

// src/server-view.js
var connectionFields = ["host", "user", "port", "key"];
var sshFields = [...connectionFields, "driver", "site", "reference", "runs"];
var pending = {
  reload: "\u6B63\u5728\u8BFB\u53D6\u5F53\u524D\u914D\u7F6E\u2026",
  connect: "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u6216\u6D4B\u8BD5 SSH \u8FDE\u63A5\u2026",
  check: "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u6216\u68C0\u67E5\u8FDC\u7A0B\u73AF\u5883\u2026",
  save: "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u6216\u4FDD\u5B58\u914D\u7F6E\u2026"
};
var states = {
  passed: "\u901A\u8FC7",
  failed: "\u672A\u901A\u8FC7",
  warning: "\u53EF\u9009\u9879\u672A\u901A\u8FC7",
  pending: "\u68C0\u67E5\u4E2D",
  inherit: "\u7EE7\u627F"
};
function showChecks(container, checks) {
  if (!Array.isArray(checks) || !checks.length || !checks.every((item) => typeof item?.ok === "boolean")) {
    throw Error("\u672A\u6536\u5230\u68C0\u67E5\u7ED3\u679C\uFF0C\u8BF7\u91CD\u8BD5\u3002");
  }
  const list = document.createElement("ul");
  for (const { label: label2, ok, detail, optional } of checks) {
    const item = document.createElement("li");
    const status = document.createElement("strong");
    status.textContent = ok ? "\u901A\u8FC7" : optional ? "\u53EF\u9009\u9879\u672A\u901A\u8FC7" : "\u672A\u901A\u8FC7";
    status.dataset.state = ok ? "passed" : optional ? "warning" : "failed";
    const title = document.createElement("span");
    title.textContent = label2;
    const note = document.createElement("span");
    note.className = "muted";
    note.textContent = detail;
    item.append(status, title, note);
    list.append(item);
  }
  container.replaceChildren(list);
}
function mountServer(panel, { request, signal, settings, onSaved, openResources }) {
  panel.innerHTML = server_view_default2;
  const find = (selector) => panel.querySelector(selector);
  const editor = find(".server-editor");
  const pane = find(".studio-pane");
  const title = editor.querySelector("h2");
  const summary = find("[data-summary]");
  const login = find('[data-step="login"]');
  const remote = find('[data-step="remote"]');
  const fields2 = editor.elements;
  const sshMode = find('input[value="ssh"]');
  const inheritedMode = find('input[value="inherit"]');
  const button = (action2) => find(`[data-action="${action2}"]`);
  const feedback = find("[data-feedback]");
  const message = feedback.querySelector("p");
  const connect = find("[data-connect]");
  const check = find("[data-check]");
  let current = null;
  const results3 = { connect: "", check: "" };
  let busy = false;
  let stale = false;
  function inform(text2, error = false, next = false) {
    feedback.hidden = !text2;
    message.textContent = text2;
    message.dataset.error = String(error);
    button("gpu").hidden = !next;
    if (text2) {
      pane.scrollTop = 0;
      feedback.scrollIntoView({ block: "nearest" });
    }
  }
  function showActive(value) {
    const target = value?.remote ? `${value.user ? `${value.user}@` : ""}${value.host} \xB7 \u7AEF\u53E3 ${value.port}` : "\u672C\u673A";
    const source = value?.mode === "ssh" ? "SSH" : "\u7EE7\u627F\u542F\u52A8\u73AF\u5883";
    find("[data-active]").textContent = !value ? "\u5C1A\u672A\u8BFB\u53D6\u914D\u7F6E" : value.mode === "none" ? "\u672A\u914D\u7F6E SSH \xB7 \u672A\u7EE7\u627F\u542F\u52A8\u73AF\u5883" : `${source} \xB7 ${target}${value.paused ? " \xB7 \u5DF2\u65AD\u5F00" : value.configured ? "" : " \xB7 \u5C1A\u672A\u914D\u7F6E\u5B8C\u6574"}`;
    const root = find("[data-root]");
    if (value?.runs) root.replaceChildren("\u4EFB\u52A1\u76EE\u5F55\uFF1A", raw(value.runs));
    else root.replaceChildren();
    find("[data-opencode]").replaceChildren("AGH \u4E3B\u673A", " \xB7 ", aiStatus(value));
  }
  function changed() {
    if (!current) return false;
    if (!sshMode.checked) return current.mode !== "inherit";
    return current.mode === "inherit" || sshFields.some((name) => fields2[name].value !== String(current[name] || (name === "port" ? 22 : "")));
  }
  function showStep(step, focus = true) {
    summary.hidden = Boolean(step);
    login.hidden = step !== "login";
    remote.hidden = step !== "remote";
    if (!step) showDraft();
    title.textContent = !step ? "\u8FDE\u63A5\u65B9\u5F0F" : step === "login" ? "SSH \u767B\u5F55" : "\u8FDC\u7A0B\u5B9E\u9A8C\u73AF\u5883";
    find(".server-actions").hidden = button("back").hidden = !step;
    button("connect").hidden = login.hidden;
    button("check").hidden = remote.hidden;
    button("next").hidden = login.hidden || results3.connect !== "passed";
    pane.scrollTop = 0;
    if (focus) title.focus();
  }
  function showState(action2, link, idle) {
    const state2 = sshMode.checked ? results3[action2] : "inherit";
    for (const item of [find(`[data-node="${action2}"]`), button(link)]) {
      if (item.dataset.state === state2) continue;
      item.dataset.state = state2;
      item.querySelector("[data-state-label]").textContent = states[state2] || idle;
    }
  }
  function showDraft() {
    const host = fields2.host.value;
    const user = fields2.user.value;
    const port = fields2.port.value;
    const target = host.includes(":") ? `[${host}]` : host;
    const address = host && `${user ? `${user}@` : ""}${target}${port ? `:${port}` : ""}`;
    const runs = fields2.runs.value;
    button("login").querySelector("[data-target]").replaceChildren(address ? raw(address) : "\u5C1A\u672A\u914D\u7F6E");
    button("remote").querySelector("[data-target]").replaceChildren(runs ? raw(runs) : "\u5C1A\u672A\u914D\u7F6E");
  }
  function refresh() {
    const ssh = sshMode.checked;
    find("[data-ssh]").hidden = !ssh;
    find("[data-inherit]").hidden = ssh;
    find("[data-route]").textContent = ssh ? "SSH \u8FDE\u63A5" : "\u542F\u52A8\u73AF\u5883";
    showState("connect", "login", "\u5F85\u6D4B\u8BD5");
    showState("check", "remote", "\u5F85\u68C0\u67E5");
    const connected = results3.connect === "passed";
    button("continue").querySelector("span").textContent = connected ? "\u68C0\u67E5\u73AF\u5883" : "\u6D4B\u8BD5\u8FDE\u63A5";
    button("next").hidden = login.hidden || !connected;
    find("[data-warning]").hidden = !ssh || results3.connect !== "failed" && results3.check !== "failed";
    const dirty = changed();
    const badge = find("[data-draft]");
    badge.textContent = stale ? "\u914D\u7F6E\u5DF2\u53D8\u5316" : !current ? "" : dirty ? "\u8349\u7A3F \xB7 \u672A\u4FDD\u5B58" : current.mode === "none" ? "\u5C1A\u672A\u914D\u7F6E" : "\u4E0E\u751F\u6548\u914D\u7F6E\u4E00\u81F4";
    badge.dataset.tone = stale || dirty ? "warn" : current?.configured ? "ready" : "";
    button("discard").disabled = stale || !dirty;
    button("reload").disabled = busy;
    button("reload").querySelector("span").textContent = dirty ? "\u653E\u5F03\u8349\u7A3F\u5E76\u91CD\u65B0\u52A0\u8F7D" : "\u91CD\u65B0\u52A0\u8F7D\u914D\u7F6E";
    button("save").disabled = stale || !dirty;
    button("save").querySelector("span").textContent = ssh ? "\u4FDD\u5B58\u914D\u7F6E" : "\u6062\u590D\u542F\u52A8\u73AF\u5883";
    editor.disabled = busy || !current || current.paused;
    for (const group of editor.querySelectorAll("fieldset")) group.disabled = stale;
    button("check").disabled = button("connect").disabled = stale;
  }
  function clearResults(clearLogin = true) {
    if (clearLogin) {
      results3.connect = "";
      connect.replaceChildren();
    }
    results3.check = "";
    check.replaceChildren();
    inform("");
  }
  function reset(value) {
    current = value;
    stale = false;
    showActive(value);
    if (value?.mode === "inherit") inheritedMode.checked = true;
    else sshMode.checked = true;
    for (const name of sshFields) {
      fields2[name].value = value?.[name] || (name === "port" ? "22" : "");
      validity(fields2[name], "");
    }
    const hint = keyHint(value?.hostPlatform);
    fields2.key.placeholder = hint.placeholder;
    fields2.key.title = hint.title;
    find("[data-ssh-help]").textContent = hint.help;
    validity(fields2.key, keyError(fields2.key.value, value?.hostPlatform));
    clearResults();
    showStep(null, false);
    refresh();
  }
  function draft(action2) {
    if (inheritedMode.checked) return { mode: "inherit" };
    const login2 = action2 === "connect";
    const body = login2 ? {} : { mode: "ssh" };
    for (const name of login2 ? connectionFields : sshFields) {
      const input = fields2[name];
      validity(input, "");
      if (name === "host" && !/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,252}$/.test(input.value)) {
        try {
          if (!input.value.includes(":") || !new URL(`http://[${input.value}]`).hostname.endsWith("]")) throw TypeError();
        } catch {
          validity(input, "\u8BF7\u8F93\u5165\u4E3B\u673A\u540D\u6216 IP\uFF0C\u4E0D\u542B\u7528\u6237\u540D\u3001\u534F\u8BAE\u3001\u7AEF\u53E3\u6216\u65B9\u62EC\u53F7\u3002");
        }
      }
      if (name === "user" && input.value && !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(input.value)) {
        validity(input, "\u8BF7\u8F93\u5165\u6709\u6548\u7684 SSH \u7528\u6237\u540D\u3002");
      }
      if (["site", "driver", "reference", "runs"].includes(name) && input.value && !validPosixPath(input.value)) {
        validity(input, "\u8BF7\u586B\u5199\u89C4\u8303\u7684\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4E0D\u542B\u53CD\u659C\u7EBF\u3001\u91CD\u590D\u5206\u9694\u7B26\u6216\u76F8\u5BF9\u8DEF\u5F84\u6BB5\u3002");
      }
      if (name === "key") validity(input, keyError(input.value, current.hostPlatform));
      if (name === "runs" && input.value.replace(/\/$/, "") === body.reference.replace(/\/$/, "")) {
        validity(input, "\u4EFB\u52A1\u6839\u76EE\u5F55\u4E0E\u53C2\u8003\u5B9E\u9A8C\u76EE\u5F55\u5FC5\u987B\u4E0D\u540C\u3002");
      }
      if (!input.validity.valid) {
        const step = connectionFields.includes(name) ? "login" : "remote";
        if (input.closest("[data-step]").hidden) showStep(step);
        input.reportValidity();
        return null;
      }
      body[name] = name === "port" ? input.valueAsNumber : input.value;
    }
    return body;
  }
  async function perform(action2) {
    if (busy || signal.aborted) return;
    const reload = action2 === "reload";
    if (!reload && (stale || settings()?.paused)) return;
    const body = reload ? null : draft(action2);
    if (!reload && !body) return;
    const output = action2 === "connect" ? connect : action2 === "check" ? check : null;
    busy = true;
    if (output) {
      clearResults(action2 === "connect");
      results3[action2] = "pending";
      output.dataset.error = "false";
      output.textContent = pending[action2];
      output.scrollIntoView({ block: "nearest" });
    } else inform(pending[action2]);
    refresh();
    try {
      const result = reload ? await request("/settings") : await request(`/settings/${action2}`, {
        method: "POST",
        body: JSON.stringify(body)
      });
      if (signal.aborted) return;
      if (output) {
        showChecks(output, result.checks);
        const { checks } = result;
        results3[action2] = checks.some((item) => !item.ok && !item.optional) ? "failed" : checks.some((item) => !item.ok) ? "warning" : "passed";
        if (action2 === "check") {
          results3.connect = checks[0].ok ? "passed" : "failed";
          showChecks(connect, [checks[0]]);
        }
      } else {
        reset(result);
        onSaved(result);
        inform(reload ? "\u5DF2\u91CD\u65B0\u52A0\u8F7D\u5F53\u524D\u914D\u7F6E\u3002" : "\u914D\u7F6E\u5DF2\u4FDD\u5B58\u5E76\u751F\u6548\u3002", false, !reload);
      }
    } catch (error) {
      if (signal.aborted) return;
      const reason = error.message || "\u8BF7\u6C42\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5\u3002";
      const timeout = /timeout|timed?[_ ]?out|超时/i.test(reason);
      const text2 = timeout ? `\u8BF7\u6C42\u8D85\u65F6\u3002${action2 === "save" ? "\u8BF7\u91CD\u65B0\u52A0\u8F7D\u914D\u7F6E\uFF0C\u786E\u8BA4\u4FDD\u5B58\u662F\u5426\u751F\u6548\u3002" : "\u8BF7\u68C0\u67E5\u8FDE\u63A5\u6216\u6388\u6743\u540E\u91CD\u8BD5\u3002"}` : reason;
      if (output) {
        results3[action2] = "failed";
        output.dataset.error = "true";
        output.textContent = text2;
      } else inform(text2, true);
    } finally {
      busy = false;
      if (!signal.aborted) {
        refresh();
        if (output) output.scrollIntoView({ block: "nearest" });
      }
    }
  }
  editor.addEventListener("input", (event) => {
    if (event.target === fields2.key) validity(fields2.key, keyError(fields2.key.value, current.hostPlatform));
    clearResults(!remote.contains(event.target));
    refresh();
  }, { signal });
  function overview() {
    showStep(null);
  }
  button("login").addEventListener("click", () => showStep("login"), { signal });
  button("remote").addEventListener("click", () => showStep("remote"), { signal });
  button("continue").addEventListener("click", () => showStep(results3.connect === "passed" ? "remote" : "login"), { signal });
  button("next").addEventListener("click", () => showStep("remote"), { signal });
  button("draft").addEventListener("click", overview, { signal });
  button("back").addEventListener("click", overview, { signal });
  editor.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !busy && summary.hidden) {
      event.preventDefault();
      overview();
    }
  }, { signal });
  for (const action2 of Object.keys(pending)) {
    button(action2).addEventListener("click", () => perform(action2), { signal });
  }
  button("discard").addEventListener("click", () => reset(current), { signal });
  button("gpu").addEventListener("click", () => openResources(), { signal });
  function show() {
    if (busy || signal.aborted) return;
    const value = settings();
    if (!value) {
      if (!current) reset(null);
      return perform("reload");
    }
    if (current && current.revision === value.revision) return showActive(value);
    if (!changed()) {
      const onboarding = !current && !value.configured && !value.remote;
      reset(value);
      if (onboarding) {
        sshMode.checked = true;
        refresh();
      }
      return;
    }
    stale = true;
    clearResults();
    showActive(value);
    inform("\u751F\u6548\u914D\u7F6E\u5DF2\u66F4\u6539\u3002\u8BF7\u5148\u8BB0\u5F55\u9700\u8981\u4FDD\u7559\u7684\u8349\u7A3F\u5185\u5BB9\uFF0C\u518D\u91CD\u65B0\u52A0\u8F7D\u914D\u7F6E\u3002", true);
    refresh();
  }
  show.reset = reset;
  return show;
}

// src/task-view.html
var task_view_default2 = '<div class="task-view">\n  <header class="page-head">\n    <div>\n      <h1>API \u4EFB\u52A1</h1>\n      <p class="muted">\u7B80\u5316\u4EFB\u52A1\u6309\u65F6\u95F4\u9884\u7B97\u63A8\u8FDB\uFF0C\u9047\u5230\u590D\u6838\u6B65\u9AA4\u65F6\u7B49\u5F85\u5BA1\u6279\u3002AGH \u81EA\u4E3B\u5F00\u53D1\u3001\u8865\u4E01\u5BA1\u6279\u4E0E\u4E0B\u8F7D\u8BF7\u4F7F\u7528\u300C\u6DF1\u5EA6\u4F18\u5316\uFF08L3\uFF09\u300D\u3002</p>\n    </div>\n    <div class="task-actions">\n      <button type="button" class="secondary" id="task-history" aria-controls="task-versions" hidden>\n        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>\n        <span>\u67E5\u770B\u5386\u53F2\u7248\u672C</span>\n      </button>\n      <button type="button" class="secondary" id="task-refresh">\n        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 9a8 8 0 1 0-.3 7M20 4v5h-5"/></svg>\n        \u5237\u65B0\u4EFB\u52A1\n      </button>\n      <button type="button" class="primary" id="task-new" aria-controls="task-create-sheet" aria-haspopup="dialog">\n        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16M12 4v16"/></svg>\n        \u65B0\u5EFA\u4EFB\u52A1\n      </button>\n    </div>\n  </header>\n  <div class="task-line" id="task-versions" hidden>\n    <label for="task-release"><span class="field">\u4EFB\u52A1\u6240\u5C5E\u5DE5\u4F5C\u533A</span></label>\n    <select id="task-release" autocomplete="off"></select>\n    <span class="muted" id="task-history-info" role="status"></span>\n  </div>\n  <p class="notice" id="task-readonly" role="status" hidden></p>\n  <p class="muted" id="task-busy" role="status" hidden>\u4EFB\u52A1\u8FD0\u884C\u4E2D\uFF0C\u8BF7\u6682\u7F13\u5347\u7EA7\u63D2\u4EF6\u3002</p>\n  <div class="panel-card task-line" id="task-offline" hidden>\n    <p class="muted">\u53EF\u67E5\u770B\u5DF2\u6709\u4EFB\u52A1\u3002\u65B0\u5EFA\u4EFB\u52A1\u524D\uFF0C\u8BF7\u5148\u914D\u7F6E GPU \u670D\u52A1\u5668\u548C\u5B9E\u9A8C\u76EE\u5F55\u3002</p>\n    <button type="button" class="secondary" id="task-server">\u914D\u7F6E\u670D\u52A1\u5668</button>\n  </div>\n  <p class="notice" id="task-message" role="status" hidden></p>\n  <p class="notice" id="task-error" data-error="true" role="alert" hidden></p>\n  <div class="studio-split">\n    <section class="studio-scene">\n      <div class="task-placeholder">\n        <svg viewBox="0 0 24 24" aria-hidden="true" class="icon"><path d="M2 4h20v16H2zM6 9l3 3-3 3m6 0h5"/></svg>\n        <p class="muted" id="task-empty" role="status">\u6B63\u5728\u8BFB\u53D6\u4EFB\u52A1\u2026</p>\n      </div>\n      <div id="task-dial" hidden>\n        <div translate="no"><h2 id="task-name"></h2><p class="run-id" id="task-id"></p></div>\n        <div class="task-gauge">\n          <svg viewBox="0 0 420 420" aria-hidden="true" fill="none">\n            <defs>\n              <g id="task-ticks">\n                <circle r="151" stroke-width="8" pathLength="100" stroke-dasharray=".3 .7"/>\n                <circle r="147" stroke-width="16" pathLength="100" stroke-dasharray=".3 4.7"/>\n              </g>\n              <mask id="task-sweep" maskUnits="userSpaceOnUse" x="-160" y="-160" width="320" height="320">\n                <circle r="147" stroke="white" stroke-width="18" pathLength="100" class="task-arc"/>\n              </mask>\n            </defs>\n            <g transform="translate(210 210)">\n              <circle r="185" class="task-orbit" stroke="currentColor" stroke-width="2" stroke-dasharray="100 14 4 450" opacity=".7"/>\n              <circle r="171" fill="var(--glow)" stroke="var(--grid-line)"/>\n              <g transform="rotate(-90)">\n                <use href="#task-ticks" stroke="var(--grid-line)"/>\n                <use href="#task-ticks" stroke="currentColor" mask="url(#task-sweep)"/>\n                <circle r="128" fill="var(--card)" stroke="var(--grid-line)" stroke-width="7"/>\n                <circle r="128" class="task-arc task-glow" pathLength="100" stroke="currentColor" stroke-width="15"/>\n                <circle r="128" class="task-arc" pathLength="100" stroke="currentColor" stroke-width="6"/>\n              </g>\n            </g>\n          </svg>\n          <div class="task-readout">\n            <strong id="task-status"></strong>\n            <span id="task-percent" role="progressbar" aria-label="\u4EFB\u52A1\u8FDB\u5EA6"></span>\n            <span id="task-stage"></span>\n          </div>\n        </div>\n        <ol id="task-stages" aria-label="\u4EFB\u52A1\u9636\u6BB5"></ol>\n        <p class="muted task-hint">\u7B49\u5F85\u5BA1\u6279\u7684\u65F6\u95F4\u8BA1\u5165\u4EFB\u52A1\u9884\u7B97\u3002</p>\n      </div>\n    </section>\n    <aside class="studio-pane task-sidebar">\n      <div class="task-line"><h2 id="task-list-title">\u6700\u8FD1\u4EFB\u52A1</h2><span class="muted" id="task-count"></span></div>\n      <div id="task-list" aria-labelledby="task-list-title"></div>\n      <button type="button" class="text-button" id="task-more" aria-controls="task-list" hidden>\u52A0\u8F7D\u66F4\u591A\u4EFB\u52A1</button>\n      <div id="task-detail" hidden>\n        <div class="task-line">\n          <h2 id="task-detail-title">\u4EFB\u52A1\u8BE6\u60C5</h2>\n          <button type="button" class="text-button" id="task-open-report" aria-haspopup="dialog">\n            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 2h9l5 5v15H5zM14 2v6h5M9 12h6m-6 4h5"/></svg>\n            \u4EFB\u52A1\u62A5\u544A\n          </button>\n        </div>\n        <dl id="task-facts"></dl>\n        <p id="task-reason" translate="no" hidden></p>\n        <div class="task-actions task-controls">\n          <button class="text-button" type="button" id="task-cancel" aria-haspopup="dialog" hidden>\u53D6\u6D88\u4EFB\u52A1</button>\n          <button class="secondary" type="button" id="task-run" hidden>\u67E5\u770B\u5173\u8054\u5B9E\u9A8C</button>\n          <button class="primary" type="button" id="task-open-review" aria-haspopup="dialog" hidden>\n            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l5 5L20 6"/></svg>\n            \u590D\u6838\u4EFB\u52A1\n          </button>\n        </div>\n        <section class="capture-history" id="task-captures" hidden></section>\n      </div>\n    </aside>\n  </div>\n\n  <dialog class="studio-detail task-sheet" id="task-create-sheet" aria-labelledby="task-create-title" closedby="any">\n    <form id="task-create">\n      <div class="task-line task-sheet-head">\n        <h2 id="task-create-title">\u65B0\u5EFA\u7B80\u5316\u4EFB\u52A1</h2>\n        <button class="text-button" type="button" id="task-close" aria-label="\u5173\u95ED\u9762\u677F" data-dismiss>\n          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg>\n        </button>\n      </div>\n      <div class="task-sheet-body">\n        <p class="muted">\u4EE5 <code>sglang:baseline</code> \u4E3A\u57FA\u7EBF\uFF0C\u964D\u4F4E\u6BCF\u4E2A\u8F93\u51FA\u8BCD\u5143\u7684\u8017\u65F6\uFF08TPOT\uFF09\u3002\u9884\u7B97\u4E3A 10 \u81F3 4320 \u5206\u949F\uFF0C\u4ECE\u542F\u52A8\u65F6\u7B97\u8D77\uFF0C\u5305\u542B\u7B49\u5F85\u5BA1\u6279\u7684\u65F6\u95F4\u3002</p>\n        <div class="task-inputs">\n          <label><span class="field">\u670D\u52A1\u5668\u6A21\u578B</span><select id="task-model" required></select></label>\n          <label id="task-path-field" hidden>\n            <span class="field">\u5B9E\u9A8C\u670D\u52A1\u5668\u4E0A\u7684\u6A21\u578B\u7EDD\u5BF9\u8DEF\u5F84</span>\n            <input id="task-model-path" type="text" placeholder="/models/MyModel" autocomplete="off" spellcheck="false" required disabled>\n          </label>\n          <label><span class="field">GPU \u5F20\u6570</span><input id="task-gpus" type="number" min="1" step="1" value="1" required></label>\n          <label><span class="field">\u9884\u7B97\uFF08\u5206\u949F\uFF09</span><input id="task-budget" type="number" min="10" max="4320" step="1" value="1440" required></label>\n        </div>\n        <div class="capture-consent">\n          <label for="task-auto-capture">S3 \u81EA\u52A8\u8865\u91C7</label>\n          <select id="task-auto-capture" autocomplete="off" aria-describedby="task-capture-hint"></select>\n          <small id="task-capture-hint" aria-live="polite"></small>\n        </div>\n        <p class="muted" id="task-development">\u672C\u5165\u53E3\u4EC5\u540C\u673A Linux \u4E0A\u7684 OpenCode \u53EF\u6839\u636E\u5B9E\u6D4B\u70ED\u70B9\u548C\u516C\u5F00\u8D44\u6599\u5F00\u53D1\u65B0\u8865\u4E01\uFF0C\u5F00\u53D1\u65F6\u53EF\u80FD\u5411\u6A21\u578B\u670D\u52A1\u53D1\u9001\u6846\u67B6\u6E90\u7801\u3002\u672A\u542F\u7528\u65F6\uFF0C\u4EFB\u52A1\u53EF\u80FD\u5728 S3 \u6682\u505C\u3002SSH \u81EA\u4E3B\u5F00\u53D1\u8BF7\u4F7F\u7528\u300C\u6DF1\u5EA6\u4F18\u5316\uFF08L3\uFF09\u300D\u7684 AGH \u6A21\u578B\u3002</p>\n      </div>\n      <footer>\n        <p class="muted" id="task-check" role="status"></p>\n        <p class="dialog-error" role="alert"></p>\n        <div class="task-actions">\n          <button class="secondary" type="button" id="task-recheck">\u91CD\u65B0\u9884\u68C0</button>\n          <button class="primary" id="task-submit" disabled>\u63D0\u4EA4\u4EFB\u52A1</button>\n        </div>\n      </footer>\n    </form>\n  </dialog>\n  <dialog class="studio-detail task-sheet" id="task-review-sheet" aria-labelledby="task-review-title" closedby="any">\n    <form id="task-review">\n      <div class="task-line task-sheet-head">\n        <h2 id="task-review-title">\u4EBA\u5DE5\u5BA1\u6279</h2>\n        <button class="text-button" type="button" aria-label="\u5173\u95ED\u9762\u677F" data-dismiss>\n          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg>\n        </button>\n      </div>\n      <div class="task-sheet-body">\n        <div class="task-identity" translate="no"></div>\n        <p id="task-review-reason" translate="no"></p>\n        <label><span class="field">\u672C\u6B21\u51B3\u5B9A</span><select id="task-decision" required></select></label>\n        <label><span class="field">\u5BA1\u6279\u5907\u6CE8\uFF08\u9009\u586B\uFF09</span><textarea id="task-note" rows="4" placeholder="\u586B\u5199\u590D\u6838\u4F9D\u636E\u6216\u505C\u6B62\u539F\u56E0\uFF0C\u8BF7\u52FF\u5305\u542B\u5BC6\u94A5\u7B49\u654F\u611F\u4FE1\u606F"></textarea></label>\n        <p class="muted">\u9A73\u56DE\u6216\u505C\u6B62\u5C06\u7ED3\u675F\u672C\u4EFB\u52A1\u3002</p>\n      </div>\n      <footer>\n        <p class="dialog-error" role="alert"></p>\n        <div class="task-actions">\n          <button class="secondary" type="button" data-dismiss>\u8FD4\u56DE\u4EFB\u52A1</button>\n          <button class="primary" id="task-approve">\u63D0\u4EA4\u51B3\u5B9A</button>\n        </div>\n      </footer>\n    </form>\n  </dialog>\n  <dialog class="studio-detail task-sheet" id="task-report-sheet" aria-labelledby="task-report-title" closedby="any">\n    <div class="task-line task-sheet-head">\n      <h2 id="task-report-title">\u4EFB\u52A1\u62A5\u544A</h2>\n      <button class="text-button" type="button" id="task-close-report" aria-label="\u5173\u95ED\u62A5\u544A" data-dismiss>\n        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg>\n      </button>\n    </div>\n    <div class="task-sheet-body">\n      <div class="task-identity" translate="no"></div>\n      <p class="dialog-error" role="alert" id="task-report-error"></p>\n      <div>\n        <div class="task-line"><span id="task-report-summary"></span><strong id="task-overall" translate="no"></strong></div>\n        <progress id="task-progress" aria-label="\u4EFB\u52A1\u8FDB\u5EA6" max="1"></progress>\n      </div>\n      <div id="task-report"></div>\n      <p class="muted" id="task-report-note" translate="no"></p>\n    </div>\n  </dialog>\n  <dialog id="task-cancel-dialog" aria-labelledby="task-cancel-title" closedby="any">\n    <h2 id="task-cancel-title">\u53D6\u6D88\u4EFB\u52A1\uFF1F</h2>\n    <div class="task-identity" translate="no"></div>\n    <p class="muted">\u53D6\u6D88\u540E\u5C06\u505C\u6B62\u4EFB\u52A1\u7684\u540E\u7EED\u6B65\u9AA4\u3002</p>\n    <div class="task-actions">\n      <button type="button" class="secondary" autofocus data-dismiss>\u8FD4\u56DE\u4EFB\u52A1</button>\n      <button type="button" class="primary" id="task-confirm-cancel">\u786E\u8BA4\u53D6\u6D88\u4EFB\u52A1</button>\n    </div>\n  </dialog>\n</div>\n';

// src/task-view.js
var tasks = "/v1/tasks";
var validId = /^t_[a-f0-9]{12}$/;
var working = /* @__PURE__ */ new Set(["queued", "running", "needs_human"]);
var statuses = {
  queued: "\u6392\u961F\u4E2D",
  running: "\u8FD0\u884C\u4E2D",
  needs_human: "\u5F85\u5BA1\u6279",
  succeeded: "\u4F18\u5316\u6210\u529F",
  succeeded_no_gain: "\u5B8C\u6210 \xB7 \u672A\u83B7\u6536\u76CA",
  failed: "\u6267\u884C\u5931\u8D25",
  cancelled: "\u5DF2\u53D6\u6D88"
};
var stages = {
  queued: "\u7B49\u5F85\u542F\u52A8",
  preparing: "\u51C6\u5907\u4E0E\u57FA\u7EBF",
  profiling: "\u6027\u80FD\u5206\u6790",
  screening: "\u5019\u9009\u7B5B\u9009",
  developing: "\u5F00\u53D1\u4E0E\u9A8C\u8BC1",
  validating: "\u6027\u80FD\u4E0E\u8D28\u91CF\u9A8C\u6536",
  reporting: "\u751F\u6210\u62A5\u544A",
  finished: "\u5DF2\u7ED3\u675F"
};
var decisions = {
  approve: "\u6279\u51C6",
  continue: "\u63A5\u53D7\u57FA\u7EBF\u5E76\u7EE7\u7EED",
  accept: "\u786E\u8BA4\u5E76\u7EE7\u7EED",
  reject: "\u9A73\u56DE\u5E76\u7ED3\u675F",
  stop: "\u505C\u6B62\u4EFB\u52A1"
};
var results2 = { done: "\u5DF2\u5B8C\u6210", pass: "\u901A\u8FC7", fail: "\u672A\u901A\u8FC7" };
var label = (map, key) => Object.hasOwn(map, key) ? map[key] : key;
var percentage = (value) => Math.round(value * 1e3) / 10;
var stageProgress = (task) => `${label(stages, task.stage)} \xB7 ${percentage(task.progress)}%`;
function setupDial($) {
  const dial = $("dial");
  const steps2 = $("stages");
  for (const [stage, name] of Object.entries(stages)) {
    if (stage === "queued" || stage === "finished") continue;
    const item = element2("li", name);
    item.dataset.stage = stage;
    steps2.append(item);
  }
  return (task, live2) => {
    dial.hidden = false;
    dial.dataset.status = task.status;
    dial.classList.toggle("task-live", live2);
    dial.style.setProperty("--task-remaining", 100 * (1 - task.progress));
    $("status").textContent = label(statuses, task.status);
    $("stage").textContent = label(stages, task.stage);
    const percent = percentage(task.progress);
    $("percent").textContent = `${percent}%`;
    $("percent").setAttribute("aria-valuenow", percent);
    $("progress").value = task.progress;
    $("report-summary").textContent = `${label(statuses, task.status)} \xB7 ${stageProgress(task)}`;
    $("report-error").textContent = "";
    for (const step of steps2.children) {
      if (step.dataset.stage === task.stage) step.setAttribute("aria-current", "step");
      else step.removeAttribute("aria-current");
    }
  };
}
function element2(tag, text2, original = false) {
  const node = document.createElement(tag);
  if (original) node.translate = false;
  node.textContent = text2 ?? "\u2014";
  return node;
}
function table(title, headings2, rows, resultLabels) {
  const node = document.createElement("table");
  node.createCaption().textContent = title;
  const header = node.createTHead().insertRow();
  for (const heading of headings2) header.append(element2("th", heading));
  const body = node.createTBody();
  for (const cells of rows) {
    const row = body.insertRow();
    cells.forEach((value, i) => {
      const localized = resultLabels && i === 2 && Object.hasOwn(resultLabels, value);
      row.append(element2(i ? "td" : "th", localized ? resultLabels[value] : value, !localized));
    });
  }
  return node;
}
function renderReport($, { metrics, changes, image_ref, note }) {
  const report2 = $("report");
  report2.replaceChildren();
  $("overall").textContent = metrics?.overall || "";
  for (const [title, group] of [["\u4E3B\u76EE\u6807", metrics?.primary], ["\u975E\u52A3\u6307\u6807", metrics?.non_inferior]]) {
    const rows = Object.entries(group ?? {}).map(([name, metric]) => [
      name,
      Number.isFinite(metric.change_pct) ? `${metric.change_pct}%` : "\u2014",
      metric.verdict
    ]);
    if (rows.length) report2.append(table(title, ["\u6307\u6807", "\u53D8\u5316", "\u5224\u5B9A"], rows));
  }
  if (metrics?.noise_margin != null) {
    const margin = element2("p", "\u566A\u58F0\u5BB9\u9650\uFF1A");
    margin.append(raw(metrics.noise_margin));
    report2.append(margin);
  }
  if (changes?.length) {
    report2.append(table("\u5019\u9009\u53D8\u66F4", ["\u5019\u9009", "\u9636\u6BB5", "\u7ED3\u679C"], changes.map((change) => [change.candidate, change.stage, change.result]), results2));
  }
  if (image_ref) {
    const image = element2("p", "\u955C\u50CF\uFF1A");
    image.append(raw(image_ref));
    report2.append(image);
  }
  if (!report2.childElementCount) report2.append(element2("p", "\u6682\u65E0\u6307\u6807\u6216\u5019\u9009\u53D8\u66F4\u3002"));
  $("report-note").textContent = note || "";
}
function setupCreate($, { request, signal }, submit, canCreate) {
  const form = $("create");
  const sheet = $("create-sheet");
  const model = $("model");
  const path = $("model-path");
  const picker = modelPicker(model, path);
  const gpus = $("gpus");
  const check = $("check");
  const recheck = $("recheck");
  const send = $("submit");
  const capture = mountCaptureChoice($("auto-capture"), $("capture-hint"));
  let sequence = 0;
  let timer;
  let checked;
  function invalidate() {
    clearTimeout(timer);
    checked = null;
    send.disabled = true;
    return ++sequence;
  }
  sheet.onclose = () => {
    if (!sheet.open) invalidate();
  };
  function preflight(delay = 0) {
    const ticket = invalidate();
    const invalid = picker.validate();
    const id = picker.value();
    const count = gpus.valueAsNumber;
    recheck.textContent = "\u91CD\u65B0\u9884\u68C0";
    recheck.disabled = true;
    check.dataset.state = "";
    if (invalid) {
      check.textContent = invalid;
      return;
    }
    if (!Number.isSafeInteger(count) || count < 1) {
      check.textContent = "GPU \u5F20\u6570\u987B\u4E3A\u6B63\u6574\u6570\u3002";
      return;
    }
    check.textContent = "\u6B63\u5728\u68C0\u67E5\u6743\u91CD\u548C\u53EF\u7528 GPU\u2026";
    timer = setTimeout(async () => {
      try {
        const info = await request(preflightPath(id, count));
        if (signal.aborted || ticket !== sequence) return;
        if (!info.ready || info.busy) throw Error(info.reason || "\u5F53\u524D\u6CA1\u6709\u8DB3\u591F\u7684\u53EF\u7528 GPU\u3002");
        checked = { model: id, gpu_num: count };
        check.dataset.state = "ready";
        check.textContent = `\u9884\u68C0\u901A\u8FC7 \xB7 ${count} \u5F20 GPU\u3002${directoryDetails(id, info)}`;
        send.disabled = false;
      } catch (error) {
        if (signal.aborted || ticket !== sequence) return;
        check.dataset.state = "error";
        check.textContent = error.message;
      } finally {
        if (!signal.aborted && ticket === sequence) recheck.disabled = false;
      }
    }, delay);
  }
  async function loadModels() {
    const ticket = invalidate();
    const current = () => !signal.aborted && ticket === sequence;
    gpus.disabled = recheck.disabled = true;
    check.dataset.state = "";
    check.textContent = "\u6B63\u5728\u83B7\u53D6\u670D\u52A1\u5668\u6A21\u578B\u2026";
    await picker.load(request, current);
    if (!current()) return;
    gpus.disabled = false;
    preflight();
  }
  $("new").onclick = () => {
    if (!canCreate()) return;
    form.querySelector(".dialog-error").textContent = "";
    capture.reset();
    sheet.showModal();
    form.querySelector(".task-sheet-body").scrollTop = 0;
    void loadModels();
  };
  model.onchange = () => preflight();
  path.oninput = () => preflight(350);
  gpus.oninput = () => preflight(350);
  recheck.onclick = () => preflight();
  form.onsubmit = (event) => {
    event.preventDefault();
    if (!sheet.open || !checked || !canCreate() || checked.model !== picker.value() || checked.gpu_num !== gpus.valueAsNumber) return;
    const body = {
      ...checked,
      objective: "tpot",
      base_image: "sglang:baseline",
      budget_minutes: $("budget").valueAsNumber,
      ...capture.payload()
    };
    invalidate();
    check.dataset.state = "";
    check.textContent = "\u518D\u6B21\u63D0\u4EA4\u524D\uFF0C\u8BF7\u5148\u6838\u5BF9\u6700\u8FD1\u4EFB\u52A1\u5E76\u91CD\u65B0\u9884\u68C0\u3002";
    void submit(tasks, { method: "POST", body: JSON.stringify(body) });
  };
  signal.addEventListener("abort", invalidate, { once: true });
}
function mountTasks(panel, context) {
  const { request, settings, signal, openServer, openRun, isVisible } = context;
  panel.innerHTML = task_view_default2;
  const $ = (name) => panel.querySelector(`#task-${name}`);
  const list = $("list");
  const history = $("history"), release = $("release"), more = $("more");
  let versions = [], archive;
  const readOnly = () => Boolean(archive || settings().upgradeRequired);
  const canCreate = () => settings().configured && !readOnly();
  const review = $("review-sheet"), reportSheet = $("report-sheet"), cancel = $("cancel-dialog");
  const renderDial = setupDial($);
  setupCreate($, context, submit, canCreate);
  for (const button of panel.querySelectorAll("[data-dismiss]")) {
    button.onclick = () => button.closest("dialog").close();
  }
  const pages = historyPages(async (path) => {
    const data = await request(path);
    if (!Array.isArray(data.tasks) || data.tasks.some((row) => !validId.test(row.task_id))) throw Error("\u4EFB\u52A1\u5217\u8868\u683C\u5F0F\u65E0\u6548\u3002");
    return data;
  }, "tasks", "task_id", (row) => working.has(row.status));
  const renderCaptures = mountCaptureHistory($("captures"));
  let rows = [];
  let selected;
  let current;
  let reviewKey;
  let pending2 = false;
  let version = 0;
  let timer;
  function showTask(dialog) {
    dialog.querySelector(".task-identity").textContent = `${current.model} \xB7 ${selected}`;
    dialog.showModal();
    const body = dialog.querySelector(".task-sheet-body");
    if (body) body.scrollTop = 0;
  }
  function clearDetail() {
    current = reviewKey = null;
    review.close();
    reportSheet.close();
    cancel.close();
    $("detail").hidden = $("dial").hidden = true;
    $("empty").hidden = false;
  }
  function message(text2, error = false) {
    $("message").textContent = text2;
    $("message").dataset.error = String(error);
    $("message").hidden = !text2;
  }
  function access() {
    history.hidden = !settings().managed;
    $("list-title").textContent = archive ? "\u5386\u53F2\u4EFB\u52A1" : "\u6700\u8FD1\u4EFB\u52A1";
    $("offline").hidden = Boolean(settings().configured) || readOnly();
    $("new").hidden = !canCreate();
    $("readonly").hidden = !readOnly();
    $("readonly").textContent = archive ? `\u5386\u53F2\u7248\u672C\u53EA\u8BFB\uFF0C\u65E0\u6CD5\u65B0\u5EFA\u3001\u5BA1\u6279\u6216\u53D6\u6D88\u4EFB\u52A1\u3002${archive.reason}` : settings().upgradeRequired ? "\u5F53\u524D\u5DE5\u4F5C\u533A\u4ECD\u4F7F\u7528\u65E7\u7248\u8FD0\u884C\u5668\uFF0C\u4EFB\u52A1\u53EA\u8BFB\u3002\u8BF7\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883\u300D\u5347\u7EA7\u5DE5\u4F5C\u533A\u540E\u518D\u64CD\u4F5C\u3002" : "";
  }
  history.onclick = async () => {
    history.disabled = release.disabled = true;
    message("");
    try {
      const { releases } = await request("/history");
      if (signal.aborted) return;
      if (!Array.isArray(releases) || releases.some((item) => !/^[a-f0-9]{64}$/.test(item.release))) throw Error("\u5386\u53F2\u7248\u672C\u5217\u8868\u683C\u5F0F\u65E0\u6548\u3002");
      versions = releases;
      const options = versions.map((item) => {
        const option = new Option(`\u5386\u53F2\u7248\u672C \xB7 ${item.release.slice(0, 12)}\uFF08\u53EA\u8BFB\uFF09`, item.release);
        option.title = item.release;
        return option;
      });
      if (archive) {
        const match = versions.find((item) => item.release === archive.release);
        if (match) archive = match;
        else {
          const missing = new Option(`\u5DF2\u4E0D\u53EF\u7528 \xB7 ${archive.release.slice(0, 12)}`, archive.release);
          missing.disabled = true;
          options.push(missing);
        }
      }
      release.replaceChildren(new Option("\u5F53\u524D\u5DE5\u4F5C\u533A", ""), ...options);
      release.value = archive?.release || "";
      $("versions").hidden = false;
      $("history-info").textContent = versions.length ? `\u5171 ${versions.length} \u4E2A\u5386\u53F2\u7248\u672C` : "\u6682\u65E0\u5386\u53F2\u7248\u672C\u3002";
      history.querySelector("span").textContent = "\u5237\u65B0\u5386\u53F2\u7248\u672C";
      access();
    } catch (error) {
      if (!signal.aborted) message(`\u65E0\u6CD5\u8BFB\u53D6\u5386\u53F2\u7248\u672C\uFF1A${error.message}`, true);
    } finally {
      history.disabled = release.disabled = false;
    }
  };
  release.onchange = () => {
    if (pending2) {
      release.value = archive?.release || "";
      return;
    }
    archive = versions.find((item) => item.release === release.value);
    $("create-sheet").close();
    pages.reset();
    rows = [];
    selected = void 0;
    more.hidden = true;
    clearDetail();
    $("empty").textContent = "\u6B63\u5728\u8BFB\u53D6\u4EFB\u52A1\u2026";
    list.scrollTop = 0;
    message("");
    access();
    renderList();
    void load();
  };
  function renderList() {
    if (list.children.length > rows.length || rows.some((row, i) => list.children[i] && list.children[i].value !== row.task_id)) {
      list.replaceChildren();
    }
    let busy = false;
    rows.forEach((row, i) => {
      let button = list.children[i];
      if (!button) {
        button = document.createElement("button");
        button.className = "run-button";
        button.value = row.task_id;
        const time = document.createElement("time");
        time.textContent = formatDate(time, new Date(row.created_at * 1e3), "datetime");
        const badge = document.createElement("span");
        badge.className = "studio-badge";
        button.append(element2("strong", row.model, true), badge, document.createElement("span"), element2("small", row.task_id, true), time);
        button.onclick = () => {
          if (selected === row.task_id || pending2) return;
          message("");
          void load(row.task_id);
        };
        list.append(button);
      }
      const active2 = row.task_id === selected;
      button.setAttribute("aria-current", String(active2));
      const data = active2 && current ? current : row;
      if (data.status === "queued" || data.status === "running") busy = true;
      if (button.dataset.status !== data.status) {
        button.dataset.status = data.status;
        button.children[1].textContent = label(statuses, data.status);
      }
      const summary = stageProgress(data);
      if (button.dataset.summary !== summary) {
        button.dataset.summary = summary;
        button.children[2].textContent = summary;
      }
    });
    $("busy").hidden = !busy || Boolean(archive);
    $("count").textContent = `\u5DF2\u52A0\u8F7D ${rows.length} \u6761`;
  }
  function renderReview(task) {
    const options = !readOnly() && task.status === "needs_human" ? task.options : null;
    const key = options?.length && JSON.stringify([task.task_id, task.stage, task.reason, options]);
    if (key === reviewKey) return;
    reviewKey = key;
    review.close();
    $("open-review").hidden = !key;
    $("detail-title").textContent = key ? "\u4EBA\u5DE5\u5BA1\u6279" : "\u4EFB\u52A1\u8BE6\u60C5";
    $("note").value = "";
    if (!key) return;
    $("review-reason").textContent = task.reason || "";
    $("decision").replaceChildren(new Option("\u8BF7\u9009\u62E9\u51B3\u5B9A", ""), ...options.map((value) => new Option(label(decisions, value), value)));
  }
  function renderDetail(task) {
    current = task;
    $("empty").hidden = true;
    $("detail").hidden = false;
    $("name").textContent = task.model;
    $("id").textContent = task.task_id;
    renderDial(task, !archive);
    const seconds = task.elapsed_seconds;
    const facts2 = $("facts");
    facts2.replaceChildren();
    function fact(name, value, original = false) {
      const item = document.createElement("div");
      item.append(element2("dt", name), element2("dd", value, original));
      facts2.append(item);
    }
    fact("\u4F18\u5316\u76EE\u6807", task.objective.toUpperCase(), true);
    const permission = captureAuthorization(task);
    if (permission) fact("\u521B\u5EFA\u65F6\u81EA\u52A8\u8865\u91C7", permission);
    renderCaptures(`${archive?.release || ""}/${task.task_id}`, task.capture_history);
    fact("\u5DF2\u7528\u65F6\u95F4", `${Math.floor(seconds / 3600)} \u65F6 ${Math.floor(seconds / 60) % 60} \u5206 ${seconds % 60} \u79D2`);
    if (task.current_operator) fact("\u5F53\u524D\u7B97\u5B50", task.current_operator, true);
    $("reason").hidden = !task.reason;
    $("reason").textContent = task.reason || "";
    $("cancel").hidden = readOnly() || !working.has(task.status);
    if ($("cancel").hidden) cancel.close();
    $("run").hidden = !task.run_id;
    $("run").title = task.run_id || "";
    renderReview(task);
    renderReport($, task);
    renderList();
  }
  async function load(id, mode = "refresh") {
    if (pending2 || signal.aborted) return;
    clearTimeout(timer);
    const ticket = ++version;
    const stale = () => signal.aborted || ticket !== version;
    const endpoint = archive ? `/history/${archive.release}${tasks}` : tasks;
    $("refresh").disabled = more.disabled = true;
    $("error").hidden = true;
    try {
      if (!id) {
        const append = mode === "more";
        const result = await pages.load(`${endpoint}?limit=100`, () => !stale(), append);
        if (stale()) return;
        const previous = rows.length;
        rows = result.items;
        more.hidden = !result.hasMore;
        if (append) {
          renderList();
          list.children[previous]?.scrollIntoView({ block: "nearest" });
          return;
        }
        id = rows.find((row) => row.task_id === selected)?.task_id ?? rows[0]?.task_id;
      }
      if (id !== selected || !id) {
        selected = id;
        clearDetail();
        $("empty").textContent = id ? "\u6B63\u5728\u8BFB\u53D6\u4EFB\u52A1\u8BE6\u60C5\u2026" : archive ? "\u6B64\u5386\u53F2\u7248\u672C\u6CA1\u6709 API \u4EFB\u52A1\u3002" : "\u6682\u65E0\u7B80\u5316\u4EFB\u52A1\u3002\u5B9E\u9A8C\u9875\u521B\u5EFA\u7684\u5B9E\u9A8C\u4E0D\u4F1A\u5217\u5728\u8FD9\u91CC\u3002";
      }
      renderList();
      if (!id || mode === "poll" && current && !working.has(current.status)) return;
      const task = await request(`${endpoint}/${id}`);
      if (stale()) return;
      if (task.task_id !== id) throw Error("\u4EFB\u52A1\u8BE6\u60C5\u4E0E\u9009\u62E9\u4E0D\u7B26\uFF0C\u8BF7\u5237\u65B0\u3002");
      renderDetail(task);
      if (!working.has(task.status)) {
        const report2 = await request(`${endpoint}/${id}/report`);
        if (stale()) return;
        if (report2.task_id !== id) throw Error("\u4EFB\u52A1\u62A5\u544A\u4E0E\u9009\u62E9\u4E0D\u7B26\uFF0C\u8BF7\u5237\u65B0\u3002");
        renderReport($, report2);
      }
    } catch (error) {
      if (stale()) return;
      $("error").textContent = error.message;
      $("error").hidden = false;
      if (id && current) $("report-error").textContent = error.message;
      if (!current) $("empty").textContent = "\u672A\u80FD\u8BFB\u53D6\u4EFB\u52A1\uFF0C\u8BF7\u5237\u65B0\u91CD\u8BD5\u3002";
    } finally {
      if (!stale()) {
        $("refresh").disabled = more.disabled = false;
        if (!archive && rows.some((row) => working.has(row.task_id === selected && current ? current.status : row.status))) {
          timer = setTimeout(() => {
            if (isVisible()) void load(null, "poll");
          }, 1e4);
        }
      }
    }
  }
  async function submit(path, options) {
    if (pending2 || signal.aborted || readOnly()) return;
    pending2 = true;
    const dialog = panel.querySelector("dialog[open]");
    dialog?.close();
    ++version;
    clearTimeout(timer);
    panel.inert = true;
    message("\u6B63\u5728\u7B49\u5F85\u64CD\u4F5C\u56DE\u6267\u2026");
    try {
      const result = await request(path, options);
      if (signal.aborted) return;
      if (!validId.test(result.task_id) || path !== tasks && result.task_id !== selected) throw Error("\u56DE\u6267\u4E2D\u7684\u4EFB\u52A1\u7F16\u53F7\u65E0\u6548\uFF0C\u8BF7\u6838\u5BF9\u6700\u8FD1\u4EFB\u52A1\u3002");
      if (path === tasks) {
        selected = result.task_id;
        clearDetail();
        $("empty").textContent = "\u6B63\u5728\u8BFB\u53D6\u4EFB\u52A1\u8BE6\u60C5\u2026";
        list.scrollTop = 0;
        message(`\u4EFB\u52A1 ${selected} \u5DF2\u63D0\u4EA4\u3002`);
      } else {
        renderDetail(result);
        message(result.status === "cancelled" ? "\u5DF2\u53D6\u6D88\u4EFB\u52A1\uFF0C\u505C\u6B62\u540E\u7EED\u63A8\u8FDB\u3002" : "\u5BA1\u6279\u51B3\u5B9A\u5DF2\u63D0\u4EA4\u3002");
      }
    } catch (error) {
      if (signal.aborted) return;
      message(error.message, true);
      const feedback = dialog?.querySelector(".dialog-error");
      if (feedback && isVisible() && !readOnly()) {
        feedback.textContent = error.message;
        dialog.showModal();
      }
    } finally {
      pending2 = false;
      panel.inert = false;
      if (!signal.aborted) await load();
    }
  }
  $("open-report").onclick = () => showTask(reportSheet);
  $("open-review").onclick = () => {
    review.querySelector(".dialog-error").textContent = "";
    showTask(review);
  };
  $("review").onsubmit = (event) => {
    event.preventDefault();
    const decision = $("decision").value;
    if (!review.open || readOnly() || current?.status !== "needs_human" || !current.options?.includes(decision)) return;
    const params = new URLSearchParams({ decision });
    const note = $("note").value.trim();
    if (note) params.set("note", note);
    const path = `${tasks}/${selected}/approve?${params}`;
    if (path.length > 2048) {
      review.querySelector(".dialog-error").textContent = "\u5BA1\u6279\u5907\u6CE8\u7F16\u7801\u540E\u8D85\u51FA\u8BF7\u6C42\u957F\u5EA6\uFF0C\u8BF7\u7F29\u77ED\u5907\u6CE8\u3002";
      return;
    }
    void submit(path, { method: "POST" });
  };
  $("cancel").onclick = () => showTask(cancel);
  $("confirm-cancel").onclick = () => {
    if (cancel.open && !readOnly() && working.has(current?.status)) void submit(`${tasks}/${selected}`, { method: "DELETE" });
  };
  $("run").onclick = () => {
    if (current?.run_id) openRun(current.run_id, archive?.release);
  };
  if (settings().host && !settings().configured) {
    $("offline").querySelector("p").textContent = "SSH \u670D\u52A1\u5668\u5DF2\u914D\u7F6E\u3002\u53EF\u67E5\u770B\u5DF2\u6709\u4EFB\u52A1\uFF0C\u542F\u7528 L3 \u540E\u624D\u80FD\u65B0\u5EFA\u4EFB\u52A1\u3002";
    $("server").textContent = "\u67E5\u770B\u6DF1\u5EA6\u4F18\u5316\u72B6\u6001";
    $("server").onclick = () => openRun();
  } else $("server").onclick = () => openServer();
  $("refresh").onclick = () => load();
  more.onclick = () => load(null, "more");
  signal.addEventListener("abort", () => {
    clearTimeout(timer);
    panel.querySelector("dialog[open]")?.close();
  }, { once: true });
  return () => {
    access();
    if (!$("refresh").disabled) void load();
  };
}

// src/setup-view.html
var setup_view_default2 = '<section class="setup-view">\n  <div class="setup-desk">\n    <div class="setup-layout">\n      <header class="setup-head">\n        <div class="setup-identity">\n          <div class="setup-row"><h1 data-host></h1><span data-state-badge></span></div>\n          <p class="muted" data-current></p>\n        </div>\n        <div class="setup-actions">\n          <button class="secondary" data-edit-login>\n            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z"/></svg>\u8FDE\u63A5\u8BBE\u7F6E\n          </button>\n          <button class="primary" data-quick-check>\n            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5M3 12h5l2-4 4 8 2-4h5"/></svg><span>\u68C0\u6D4B\u73AF\u5883</span>\n          </button>\n          <button class="primary" data-change="reconnect" hidden>\u91CD\u65B0\u8FDE\u63A5</button>\n          <button class="secondary" data-manage aria-label="\u8FDE\u63A5\u7BA1\u7406" title="\u8FDE\u63A5\u7BA1\u7406" aria-expanded="false" aria-controls="connection-tools">\n            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path style="stroke-width:3.5" d="M5 12h.1m6.9 0h.1m6.9 0h.1"/></svg>\n          </button>\n        </div>\n      </header>\n      <div class="setup-notices">\n        <p data-connection-detail hidden></p>\n        <p class="muted" data-upgrade-hint hidden>\u63D2\u4EF6\u7684\u8FDC\u7AEF\u7EC4\u4EF6\u5DF2\u66F4\u65B0\u3002\u539F\u8BB0\u5F55\u53EF\u5728\u6DF1\u5EA6\u4F18\u5316\u548C API \u4EFB\u52A1\u4E2D\u53EA\u8BFB\u67E5\u770B\u3002\u91CD\u65B0\u68C0\u6D4B\u5E76\u521D\u59CB\u5316\u540E\uFF0C\u4F1A\u6838\u5BF9\u80FD\u5426\u6CBF\u7528 S0\u3002</p>\n        <p role="status" hidden></p>\n      </div>\n      <div class="setup-stage">\n        <div class="assembly hold">\n          <button class="label" data-open="report"><strong data-hardware></strong><small data-runtime></small></button>\n          <button class="node left" data-open="python" aria-label="\u672C\u5730 Python \u8FD0\u884C\u65F6">\n            <span class="node-head">\n              <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3m6 0h4"/></svg>\n              <span data-runtime-label></span>\n            </span>\n            <strong>\u672C\u5730 Python</strong><small data-python-caption translate="no"></small>\n          </button>\n          <button class="node right" data-ai-toggle aria-label="\u914D\u7F6E L3 \u667A\u80FD\u52A9\u624B" aria-expanded="false" aria-controls="assistant-body">\n            <span class="node-head">\n              <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 5q1 7 8 8-7 1-8 8-1-7-8-8 7-1 8-8ZM18 2v6m-3-3h6M19 17v4m-2-2h4"/></svg>\n              <span data-agent-state></span>\n            </span>\n            <strong>L3 \u667A\u80FD\u52A9\u624B</strong><small data-agent-caption></small>\n          </button>\n        </div>\n      </div>\n      <section class="setup-guide" aria-label="\u914D\u7F6E\u8FDB\u5EA6">\n        <div class="setup-head"><h2>\u73AF\u5883\u914D\u7F6E</h2>\n    <button class="secondary" data-go="openServer">\n      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h4m4 0h8M4 12h10m4 0h2M4 18h3m4 0h9"/><circle cx="10" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="9" cy="18" r="2"/></svg>\n      \u9AD8\u7EA7\u624B\u52A8\u914D\u7F6E\n    </button>\n        </div>\n        <ol>\n          <li><button data-jump="login"><i><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 4a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2"/></svg></i>SSH \u8FDE\u63A5<small></small></button></li>\n          <li><button data-jump="report"><i><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H4v5m12-5h4v5M8 21H4v-5m12 5h4v-5M2 12h20"/></svg></i>\u73AF\u5883\u68C0\u6D4B<small></small></button></li>\n          <li><button data-jump="workspace"><i><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5m-9 5v10M8 4.5l9 5"/></svg></i>\u521D\u59CB\u5316\u5DE5\u4F5C\u533A<small></small></button></li>\n          <li><button data-jump="l3"><i><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6m-5 0v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3M7 15h10"/></svg></i>L3 \u73AF\u5883\u5411\u5BFC<small></small></button></li>\n        </ol>\n      </section>\n    </div>\n  </div>\n  <div class="setup-veil"></div>\n  <aside class="setup-sheet" aria-labelledby="setup-heading" inert>\n    <div class="setup-head">\n      <div><small data-kicker></small><h2 id="setup-heading" tabindex="-1"></h2></div>\n      <button data-close-setup aria-label="\u5173\u95ED\u9762\u677F"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg></button>\n    </div>\n    <div class="setup-scroll">\n      <section id="connection-tools" data-pane="manage" hidden>\n        <button class="secondary" data-edit-login>\u8FDE\u63A5\u8BBE\u7F6E</button>\n        <div data-connection hidden>\n        <button type="button" class="secondary" data-change="disconnect">\u65AD\u5F00\u8FDE\u63A5</button>\n        <div class="setup-row">\n          <p class="muted" data-connection-help></p>\n          <code data-release hidden></code>\n        </div>\n        <button class="text-button" type="button" data-upgrade-check>\u5347\u7EA7\u524D\u68C0\u67E5\u4EFB\u52A1</button>\n        <p class="muted" data-upgrade-result aria-live="polite"></p>\n        <div class="setup-row" data-delete-row>\n          <button type="button" class="text-button" data-change="delete" aria-describedby="delete-help">\n            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16m-11 0V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg>\u5220\u9664\u914D\u7F6E\n          </button>\n          <p id="delete-help" class="muted">\u4EC5\u79FB\u9664 SSH \u914D\u7F6E\uFF0C\u4FDD\u7559\u79C1\u94A5\u3001\u52A9\u624B\u3001\u8BC4\u6D4B\u6570\u636E\u548C\u8FDC\u7A0B\u6587\u4EF6\u3002</p>\n        </div>\n      </div>\n    </section>\n      <section data-pane="python" data-local-python hidden>\n        <strong data-python-state aria-live="polite"></strong>\n        <span data-python-meta translate="no"></span>\n        <div class="setup-actions">\n          <button class="secondary" type="button" data-python-check>\u91CD\u65B0\u68C0\u6D4B</button>\n          <button class="primary" type="button" data-python-install hidden>\u4E0B\u8F7D\u5E76\u5B89\u88C5</button>\n        </div>\n      <p class="muted" data-python-help>\u4F9B AGH \u4E3B\u673A\u4E0A\u7684 PAA \u5F15\u64CE\u4F7F\u7528\uFF0C\u4E0D\u4FEE\u6539\u7CFB\u7EDF Python \u6216\u8FDC\u7A0B GPU \u670D\u52A1\u5668\u3002</p>\n      <p data-python-error hidden aria-live="polite"></p>\n    </section>\n      <form data-pane="login" hidden autocomplete="off" spellcheck="false" novalidate>\n        <div class="setup-tabs">\n          <button type="button" data-tab="ssh">SSH \u767B\u5F55</button>\n          <button type="button" data-tab="paths">\u63A8\u7406\u8DEF\u5F84</button>\n          <button type="button" data-tab="advanced">L3 \u9AD8\u7EA7</button>\n        </div>\n      <fieldset>\n          <section class="setup-fields setup-login" data-fields="ssh">\n            <label class="span-full"><span>\u4E3B\u673A\u5730\u5740\u6216 SSH \u522B\u540D <b aria-hidden="true">*</b></span><input name="host" required maxlength="253" pattern="\\S+" placeholder="\u4F8B\u5982 gpu-prod"></label>\n            <label><span>\u7528\u6237\u540D <small>\u9009\u586B</small></span><input name="user" maxlength="64" placeholder="SSH \u9ED8\u8BA4\u7528\u6237"></label>\n            <label>\u7AEF\u53E3<input name="port" type="number" required min="1" max="65535" value="22"></label>\n            <label class="span-full"><span>\u79C1\u94A5\u8DEF\u5F84 <small>\u9009\u586B</small></span><input name="key" autocapitalize="off" aria-describedby="key-help"></label>\n            <p class="muted field-hint span-full" id="key-help">\u586B\u5199 AGH \u4E3B\u673A\u4E0A\u7684\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u7559\u7A7A\u4F7F\u7528\u9ED8\u8BA4 SSH \u914D\u7F6E\u6216 SSH Agent\u3002\u4E0D\u8981\u7C98\u8D34\u79C1\u94A5\u6216\u5BC6\u7801\u3002</p>\n            <details class="span-full">\n              <summary>SSH \u767B\u5F55\u8BF4\u660E</summary>\n              <p class="muted" data-ssh-help></p>\n            </details>\n          </section>\n          <section class="setup-fields" data-fields="paths" hidden>\n            <span class="muted">\u8FDC\u7A0B Linux \u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u7559\u7A7A\u81EA\u52A8\u68C0\u6D4B</span>\n            <label>SGLang Python \u8DEF\u5F84<input name="python" pattern="/.+" maxlength="512" title="\u8BF7\u8F93\u5165\u8FDC\u7A0B\u7EDD\u5BF9\u8DEF\u5F84" placeholder="/opt/sglang/bin/python"></label>\n            <label>\u6A21\u578B\u76EE\u5F55\u6216\u5176\u7236\u76EE\u5F55<input name="modelPath" pattern="/.+" maxlength="512" title="\u8BF7\u8F93\u5165\u8FDC\u7A0B\u7EDD\u5BF9\u8DEF\u5F84" placeholder="/data/models"></label>\n            <label>SGLang \u6E90\u7801\u76EE\u5F55<input name="sourcePath" pattern="/.+" maxlength="512" aria-describedby="source-help" placeholder="/srv/sglang"></label>\n            <p class="muted field-hint" id="source-help">\u53EF\u586B\u4ED3\u5E93\u6839\u76EE\u5F55\u6216 python \u5B50\u76EE\u5F55\u3002\u8C03\u4F18\u548C L3 \u5192\u70DF\u4F1A\u8FD0\u884C\u5176\u4E2D\u7684\u4EE3\u7801\uFF0C\u8BF7\u53EA\u4F7F\u7528\u53EF\u4FE1\u6E90\u7801\u3002</p>\n          </section>\n      <section class="setup-links" data-grants hidden>\n        <div class="setup-row">\n          <strong>\u672C\u6B21\u68C0\u6D4B\u5DF2\u6388\u6743\u7684\u4ED3\u5E93\u5916\u8DEF\u5F84</strong>\n          <button type="button" class="text-button" data-revoke>\u6E05\u9664\u8349\u7A3F\u6388\u6743</button>\n        </div>\n        <code translate="no"></code>\n        <p class="muted">\u4FEE\u6539\u4EFB\u4E00\u8F93\u5165\u9879\u4F1A\u6E05\u9664\u8349\u7A3F\u6388\u6743\u3002\u53EA\u6709\u91CD\u65B0\u521D\u59CB\u5316\u540E\u624D\u4F1A\u66FF\u6362\u751F\u6548\u914D\u7F6E\u3002</p>\n      </section>\n      <section data-fields="advanced" hidden>\n        <p class="muted">\u5DF2\u6709\u7AD9\u70B9\u53EF\u624B\u52A8\u586B\u5199\u8FDC\u7A0B\u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4E0D\u652F\u6301 ~ \u6216\u73AF\u5883\u53D8\u91CF\u3002\u9996\u6B21\u914D\u7F6E\u8BF7\u7559\u7A7A\u7AD9\u70B9\u4E0E\u53C2\u8003\u5B9E\u9A8C\uFF0C\u521D\u59CB\u5316\u5DE5\u4F5C\u533A\u540E\u4F7F\u7528\u7B2C 4 \u6B65\u5411\u5BFC\u3002\u4EFB\u52A1\u6839\u76EE\u5F55\u7559\u7A7A\u4F7F\u7528\u5DE5\u4F5C\u533A\uFF0C\u6307\u5B9A\u65F6\u4F1A\u5728\u5176\u4E0B\u6309\u7528\u6237\u548C\u90E8\u7F72\u7248\u672C\u5206\u76EE\u5F55\u3002</p>\n        <div class="setup-fields">\n          <label>\u7AD9\u70B9\u914D\u7F6E\u6587\u4EF6<input name="site" pattern="/.+" maxlength="512" placeholder="/srv/paa/site.json"></label>\n          <label>\u53C2\u8003\u5B9E\u9A8C\u76EE\u5F55\uFF08\u5DF2\u5C01\u5B58 S0\uFF09<input name="reference" pattern="/.+" maxlength="512" placeholder="/srv/paa/reference"></label>\n          <label>\u53EF\u5199\u4EFB\u52A1\u6839\u76EE\u5F55<input name="runs" pattern="/.+" maxlength="410" placeholder="/srv/paa/runs"></label>\n        </div>\n      </section>\n    </fieldset>\n    <div class="setup-row setup-submit">\n      <button class="text-button" type="button" data-go="openKB">\u67E5\u770B\u516C\u5F00\u7ECF\u9A8C</button>\n      <div class="setup-row" data-draft hidden>\n        <span class="draft-label">\u8349\u7A3F\u672A\u751F\u6548</span>\n        <button type="button" class="text-button" data-reset>\n          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4v6h6M4.4 10a8 8 0 1 1 1.2 7"/></svg>\u6062\u590D\u751F\u6548\u914D\u7F6E\n        </button>\n      </div>\n      <span class="muted">\u53EA\u8BFB\u68C0\u6D4B\uFF0C\u4E0D\u5207\u6362\u670D\u52A1\u5668</span>\n      <button class="secondary" type="button" data-next-tab>\u4E0B\u4E00\u6B65</button>\n      <button class="primary" type="submit">\n        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5M3 12h5l2-4 4 8 2-4h5"/></svg>\u68C0\u6D4B\u73AF\u5883\n      </button>\n    </div>\n  </form>\n  <section data-pane="report" hidden>\n    <div data-report hidden>\n    <strong data-version></strong>\n    <p class="muted" data-target></p>\n    <p data-source hidden></p>\n    <section class="setup-links" data-links hidden>\n      <strong></strong>\n      <p data-counts></p>\n      <ol class="muted" aria-label="\u8F6F\u94FE\u63A5\u793A\u4F8B"></ol>\n    </section>\n    <section class="setup-links" data-source-issue hidden>\n      <strong></strong>\n      <p data-reason></p>\n      <p>\u6E90\u7801\u5BFC\u5165\u76EE\u5F55\uFF1A<code data-import translate="no"></code></p>\n      <p>\u8F6F\u94FE\u63A5\uFF1A<code data-link translate="no"></code></p>\n      <p>\u6307\u5411\uFF1A<code data-link-target translate="no"></code></p>\n      <p class="muted" data-advice></p>\n      <button class="secondary" data-approve-link>\u6388\u6743\u6B64\u8DEF\u5F84\u5E76\u91CD\u65B0\u68C0\u6D4B</button>\n    </section>\n    <p class="muted" data-benchmark></p>\n    <div data-checks></div>\n    <div class="setup-inventory">\n      <section><h3>GPU \xB7 \u7A7A\u95F2 / \u603B\u663E\u5B58</h3><div data-gpus></div></section>\n      <section><h3>\u8FD0\u884C\u4E2D\u7684 SGLang \u670D\u52A1</h3><div data-services></div></section>\n      <section><h3>\u672C\u5730\u6A21\u578B</h3><div data-models></div></section>\n    </div>\n    </div>\n    <p data-report-hint class="muted"></p>\n    <div class="setup-actions">\n      <button class="secondary" data-open="login">\u8FDE\u63A5\u8BBE\u7F6E</button>\n      <button class="primary" data-inspect>\u68C0\u6D4B\u73AF\u5883</button>\n      <button class="primary" data-open="workspace" hidden>\u521D\u59CB\u5316\u5DE5\u4F5C\u533A</button>\n    </div>\n  </section>\n  <section data-pane="workspace" hidden>\n    <code data-saved-workspace translate="no" hidden></code>\n    <div data-deploy hidden>\n    <strong data-deployment></strong>\n    <p class="muted" data-workspace translate="no"></p>\n    <div data-deploy-checks></div>\n    <p class="muted">\u8FDC\u7AEF\u4EC5\u5199\u5165 ~/.agh/paa/\uFF0C\u521B\u5EFA\u9694\u79BB\u7684 venv\uFF0C\u90E8\u7F72\u968F\u63D2\u4EF6\u7248\u672C\u53D1\u5E03\u7684 PAA \u9A71\u52A8\u3001\u8FD0\u884C\u5668\u548C\u516C\u5F00\u7ECF\u9A8C\u76EE\u5F55\u3002\u4E0D\u4F1A\u4FEE\u6539\u5168\u5C40 pip \u73AF\u5883\u6216\u73B0\u6709\u670D\u52A1\uFF0C\u4E5F\u4E0D\u5B89\u88C5 GPU \u9A71\u52A8\u3001CUDA \u6216 SGLang\u3002</p>\n    </div>\n    <button class="secondary" data-open="report">\u73AF\u5883\u68C0\u6D4B</button>\n    <div class="setup-row"><button class="primary" data-install>\u521D\u59CB\u5316\u5E76\u4F7F\u7528</button><span class="muted" data-install-note></span></div>\n  </section>\n  <section class="l3-wizard" data-l3 data-pane="l3" hidden>\n    <p class="muted" data-hint></p>\n    <div id="l3-body" hidden>\n      <div class="setup-row">\n        <strong data-server translate="no"></strong>\n        <button type="button" class="text-button" data-reload>\u5237\u65B0\u72B6\u6001\u4E0E\u8D44\u6E90</button>\n      </div>\n      <p data-message aria-live="polite" hidden></p>\n      <fieldset data-inputs hidden>\n        <p class="muted">\u5728\u670D\u52A1\u5668\u51C6\u5907\u5E72\u51C0\u7684\u5B98\u65B9 SGLang v0.5.22 Git \u6E90\u7801\uFF08baa9befa3815\uFF09\u3001\u5BF9\u5E94\u865A\u62DF\u73AF\u5883\u548C Nsight Systems\uFF08nsys\uFF09\u3002\u82E5\u672A\u56FA\u5B9A\u6E90\u7801\u6216\u89E3\u91CA\u5668\uFF0C\u8BF7\u56DE\u5230\u7B2C 1 \u6B65\u586B\u5199\u6E90\u7801\u76EE\u5F55\u548C\u865A\u62DF\u73AF\u5883\u7684 bin/python\uFF0C\u91CD\u65B0\u68C0\u6D4B\u5E76\u521D\u59CB\u5316\u3002\u5411\u5BFC\u4E0D\u4F1A\u5B89\u88C5\u4F9D\u8D56\u3002</p>\n        <p data-environment></p>\n        <div class="setup-fields">\n          <label>\u670D\u52A1\u5668\u6A21\u578B<select name="model" required></select></label>\n          <label>\u5192\u70DF\u670D\u52A1\u7AEF\u53E3<input type="number" name="l3Port" required min="1024" max="65535" value="30030"></label>\n          <label>nsys \u53EF\u6267\u884C\u6587\u4EF6\uFF08\u9009\u586B\uFF09<input name="nsys" maxlength="512" placeholder="\u7559\u7A7A\u81EA\u52A8\u67E5\u627E\uFF0C\u5982 /opt/nsight/bin/nsys" spellcheck="false" autocomplete="off"></label>\n        </div>\n        <p class="muted">L3 \u56FA\u5B9A\u4F7F\u7528\u968F\u63D2\u4EF6\u63D0\u4F9B\u7684 GSM8K-1319 \u6807\u51C6\u9898\u96C6\u4E0E\u8BC4\u6D4B\u534F\u8BAE\uFF0C\u4E0D\u4F7F\u7528\u4E0A\u4F20\u7684\u4E1A\u52A1\u8BF7\u6C42\u3002</p>\n        <div role="group" aria-label="\u5B9E\u9A8C\u663E\u5361">\n          <strong>\u5B9E\u9A8C\u663E\u5361 \xB7 \u4EC5\u4F7F\u7528\u52FE\u9009\u7684\u7A7A\u95F2\u5361</strong>\n          <div data-cards></div>\n        </div>\n        <p class="muted" data-availability></p>\n        <div class="setup-row">\n          <button type="button" class="secondary" data-l3-check disabled>\u540C\u6B65 GSM8K \u5E76\u68C0\u67E5\u4F9D\u8D56\u4E0E\u542F\u52A8\u53C2\u6570</button>\n          <span class="muted">AGH \u5BA1\u6279\u540E\u901A\u8FC7 SSH \u540C\u6B65\u9898\u96C6\uFF0C\u6821\u9A8C\u540E\u590D\u7528\u5DF2\u6709\u526F\u672C\u3002\u5411\u5BFC\u4F1A\u4F18\u5148\u4ECE\u63A8\u7406\u865A\u62DF\u73AF\u5883\u7684 bin \u76EE\u5F55\u67E5\u627E\u5E76\u6267\u884C ninja --version\uFF0C\u627E\u4E0D\u5230\u53EF\u6267\u884C\u6587\u4EF6\u65F6\u518D\u67E5\u7CFB\u7EDF\u8DEF\u5F84\u3002\u8BF7\u4EC5\u4F7F\u7528\u53EF\u4FE1\u73AF\u5883\u3002\u6B64\u6B65\u4E0D\u542F\u52A8\u6A21\u578B\u3002</span>\n        </div>\n      </fieldset>\n      <button class="secondary" data-edit-resources hidden>\u91CD\u65B0\u9009\u62E9\u8D44\u6E90</button>\n      <div data-results></div>\n      <section class="setup-links" data-preview hidden>\n        <strong>\u6838\u5BF9\u7AD9\u70B9\u4E0E\u542F\u52A8\u53C2\u6570</strong>\n        <code data-plan></code>\n        <p class="muted">\u786E\u8BA4\u540E\u5C06\u5728\u8FDC\u7A0B\u5DE5\u4F5C\u533A\u751F\u6210 site.json\u3001\u51BB\u7ED3\u8BC4\u6D4B\u8F93\u5165\u5E76\u542F\u52A8\u4E34\u65F6 SGLang \u670D\u52A1\u3002\u5192\u70DF\u5360\u7528\u6240\u9009 GPU\uFF0C\u53D1\u9001 41 \u4E2A\u8BF7\u6C42\uFF0C\u4E0D\u662F\u5B8C\u6574 1319 \u9898\u8BC4\u6D4B\u3002\u901A\u8FC7\u540E\u4ECD\u9700\u5355\u72EC\u786E\u8BA4\u5C01\u5B58\u3002</p>\n        <button type="button" class="primary" data-start>\u786E\u8BA4 GSM8K\uFF081319 \u9898\uFF09\u3001\u6240\u9009\u663E\u5361\u4E0E\u542F\u52A8\u53C2\u6570\uFF0C\u6267\u884C 41 \u8BF7\u6C42\u5192\u70DF</button>\n      </section>\n      <section class="setup-links" data-job hidden>\n        <strong data-step aria-live="polite"></strong>\n        <code data-evidence></code>\n        <p data-reason hidden></p>\n        <button type="button" class="secondary" data-retry hidden>\u91CD\u65B0\u9009\u62E9\u8D44\u6E90</button>\n        <p class="muted" data-confirm hidden>\u542F\u7528\u540E\u5C06\u66FF\u6362\u5F53\u524D L3 \u7AD9\u70B9\u4E0E\u53C2\u8003\u5B9E\u9A8C\uFF0C\u4E0D\u4F1A\u81EA\u52A8\u63D0\u4EA4\u6DF1\u5EA6\u5B9E\u9A8C\u3002\u5C01\u5B58 S0 \u65E0\u9700\u914D\u7F6E AI \u81EA\u52A8\u590D\u6838\u3002</p>\n        <button type="button" class="primary" data-activate hidden>\u786E\u8BA4\u5C01\u5B58 S0 \u5E76\u542F\u7528 L3</button>\n      </section>\n    </div>\n  </section>\n  <section data-ai data-pane="agent" hidden>\n    <p class="muted" data-ai-status></p>\n    <div id="assistant-body">\n    <p class="muted">\u65E0\u9700\u5148\u8FDE\u63A5 GPU \u670D\u52A1\u5668\u3002L1 / L2 \u8C03\u4F18\u548C S0 \u521D\u59CB\u5316\u4E0D\u9700\u8981\u667A\u80FD\u52A9\u624B\u3002\u5207\u6362\u5F15\u64CE\u987B\u660E\u786E\u4FDD\u5B58\uFF0C\u5931\u8D25\u65F6\u4E0D\u4F1A\u6539\u7528\u5176\u4ED6\u5F15\u64CE\u3002</p>\n    <fieldset>\n      <div class="setup-fields agent-fields" data-engine-choice>\n        <label>\u52A9\u624B\u5F15\u64CE\n          <select data-engine>\n            <option value="agh">AGH \u6A21\u578B\uFF08\u63A8\u8350\uFF09</option>\n            <option value="opencode">OpenCode\uFF08\u517C\u5BB9\u6A21\u5F0F\uFF09</option>\n          </select>\n        </label>\n        <fieldset id="agent-picker">\n          <label>AGH \u6A21\u578B\n            <select data-agent-model autocomplete="off" aria-describedby="agent-info" disabled></select>\n          </label>\n          <button type="button" class="secondary" data-agent-refresh>\n            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7"/></svg>\u5237\u65B0\u5217\u8868\n          </button>\n        </fieldset>\n      </div>\n      <fieldset data-managed-ai>\n        <p id="agent-info" class="muted" aria-live="polite" hidden></p>\n        <p data-owner-note class="muted" hidden>\u4EC5 AGH \u6240\u6709\u8005\u53EF\u67E5\u770B\u6A21\u578B\u5217\u8868\u3001\u6D4B\u8BD5\u548C\u4FDD\u5B58\u6A21\u578B\u6216\u5BA1\u6279\u81EA\u4E3B\u5F00\u53D1\u8865\u4E01\u3002</p>\n        <p data-legacy-default hidden>\u65E7\u7248\u9ED8\u8BA4\u6A21\u578B\u672A\u8BB0\u5F55\u5177\u4F53\u8D26\u6237\u3002\u6D4B\u8BD5\u5E76\u4FDD\u5B58\u5F53\u524D\u9ED8\u8BA4\u6A21\u578B\u540E\uFF0C\u65E7\u5B9E\u9A8C\u53EF\u5728\u539F\u7AD9\u70B9\u6309\u6B64\u6A21\u578B\u7EE7\u7EED\u3002</p>\n        <p>\u76F4\u63A5\u4F7F\u7528 AGH \u5DF2\u914D\u7F6E\u7684\u6A21\u578B\u8D26\u6237\uFF0C\u65E0\u9700\u586B\u5199\u5BC6\u94A5\u3002\u4FDD\u5B58\u540E\u56FA\u5B9A\u4F7F\u7528\u6240\u9009\u7EBF\u8DEF\u548C\u6A21\u578B\uFF0C\u4E0D\u8DDF\u968F AGH \u9ED8\u8BA4\u8BBE\u7F6E\u53D8\u5316\u3002</p>\n        <p class="muted">\u6D4B\u8BD5\u548C\u4FDD\u5B58\u90FD\u4F1A\u8C03\u7528\u6A21\u578B\uFF0C\u8D39\u7528\u8BB0\u5165 AGH \u8D26\u6237\u3002\u81EA\u52A8\u590D\u6838\u4F1A\u5411\u6240\u9009\u6A21\u578B\u53D1\u9001\u5B9E\u9A8C\u6458\u8981\u548C\u5019\u9009\u4FE1\u606F\uFF1B\u81EA\u4E3B\u5F00\u53D1\u9700\u5728\u65B0\u5EFA\u5B9E\u9A8C\u65F6\u53E6\u884C\u6388\u6743\u3002</p>\n        <div class="setup-row">\n          <button type="button" class="secondary" data-agent-test disabled>\u6D4B\u8BD5\u6A21\u578B</button>\n          <button type="button" class="primary" data-agent-save disabled>\u6D4B\u8BD5\u5E76\u4FDD\u5B58</button>\n        </div>\n      </fieldset>\n      <fieldset data-compatibility hidden>\n        <p>OpenCode \u53EF\u5728\u540C\u673A Linux \u4E0A\u81EA\u4E3B\u5F00\u53D1\uFF1BSSH \u6A21\u5F0F\u4EC5\u652F\u6301\u590D\u6838\u3002SSH \u4E0A\u65B0\u5EFA\u6DF1\u5EA6\u4F18\u5316\u5B9E\u9A8C\u8BF7\u4F7F\u7528 AGH \u6A21\u578B\u3002\u5207\u6362\u5F15\u64CE\u4E0D\u4F1A\u6D4B\u8BD5\u6216\u4FEE\u6539\u5DF2\u4FDD\u5B58\u7684\u5BC6\u94A5\u3002</p>\n        <div class="setup-row" data-switch>\n          <button type="button" class="primary" data-opencode-save>\u5207\u6362\u5230 OpenCode</button>\n          <span class="muted">\u5207\u6362\u540E\u53EF\u914D\u7F6E DeepSeek \u5BC6\u94A5\u3002</span>\n        </div>\n        <fieldset data-legacy>\n          <p>\u6258\u7BA1 OpenCode \u56FA\u5B9A\u4F7F\u7528 DeepSeek \u7684 <code>deepseek-flash</code>\u3002\u9996\u6B21\u6D4B\u8BD5\u6216\u4FDD\u5B58\u5BC6\u94A5\u65F6\uFF0CAGH \u4F1A\u4ECE npm \u5B98\u65B9\u4ED3\u5E93\u4E0B\u8F7D OpenCode\uFF0C\u5B89\u88C5\u5230 AGH \u4E3B\u673A\u7684\u79C1\u6709\u76EE\u5F55\u3002</p>\n          <p class="muted">\u4FDD\u5B58\u524D\u4F1A\u81EA\u52A8\u6D4B\u8BD5\u8FDE\u63A5\uFF0C\u6BCF\u6B21\u6D4B\u8BD5\u90FD\u4F1A\u8C03\u7528\u6A21\u578B\uFF0C\u53EF\u80FD\u4EA7\u751F\u8D39\u7528\u3002\u81EA\u52A8\u590D\u6838\u4F1A\u5C06\u5B9E\u9A8C\u6458\u8981\u548C\u5019\u9009\u65B9\u6848\u4FE1\u606F\u53D1\u9001\u7ED9 DeepSeek\u3002SSH \u6A21\u5F0F\u4E0D\u5411 GPU \u670D\u52A1\u5668\u53D1\u9001\u5BC6\u94A5\u3002\u672C\u673A Linux \u81EA\u52A8\u5F00\u53D1\u8FD8\u53EF\u80FD\u53D1\u9001\u6E90\u7801\u3002</p>\n          <div class="setup-fields ai-fields">\n            <label>DeepSeek API Key<input type="password" autocomplete="new-password" autocapitalize="off" spellcheck="false"></label>\n            <div class="setup-row">\n              <button type="button" class="secondary" data-test disabled>\u6D4B\u8BD5\u8FDE\u63A5</button>\n              <button type="button" class="primary" data-save disabled>\u4FDD\u5B58\u914D\u7F6E</button>\n              <button type="button" class="text-button" data-remove hidden>\u79FB\u9664\u5BC6\u94A5</button>\n            </div>\n          </div>\n        </fieldset>\n      </fieldset>\n    </fieldset>\n    <p data-message aria-live="polite" hidden></p>\n    </div>\n  </section>\n    </div>\n  </aside>\n</section>\n';

// src/setup-rack.html
var setup_rack_default2 = '<svg class="circuit" viewBox="0 0 1200 560" preserveAspectRatio="none" aria-hidden="true">\n  <defs>\n    <path id="paa-setup-wire" d="M180 242H342Q357 242 371 254L430 304Q444 315 465 315H584"/>\n  </defs>\n  <g class="signals">\n    <g>\n      <use href="#paa-setup-wire" stroke="currentColor" stroke-opacity=".23" stroke-width="2" fill="none"/>\n      <use class="beam" href="#paa-setup-wire" stroke="currentColor" stroke-width="1.5" fill="none"/>\n      <circle cx="342" cy="242" r="4" fill="var(--studio-bg)" stroke="currentColor"/>\n      <circle r="3" fill="currentColor" class="spark">\n        <animateMotion dur="3.1s" repeatCount="indefinite">\n          <mpath href="#paa-setup-wire"/>\n        </animateMotion>\n      </circle>\n    </g>\n    <g transform="translate(1200 0) scale(-1 1)">\n      <use href="#paa-setup-wire" stroke="currentColor" stroke-opacity=".23" stroke-width="2" fill="none"/>\n      <use class="beam" href="#paa-setup-wire" stroke="currentColor" stroke-width="1.5" fill="none"/>\n      <circle cx="342" cy="242" r="4" fill="var(--studio-bg)" stroke="currentColor"/>\n      <circle r="3" fill="currentColor" class="spark">\n        <animateMotion dur="3.7s" repeatCount="indefinite">\n          <mpath href="#paa-setup-wire"/>\n        </animateMotion>\n      </circle>\n    </g>\n  </g>\n</svg>\n<button class="rack" type="button" data-open="workspace" aria-label="\u521D\u59CB\u5316\u5DE5\u4F5C\u533A">\n  <svg viewBox="0 0 600 458" aria-hidden="true">\n    <defs>\n      <linearGradient id="paa-setup-edge">\n        <stop stop-color="#4581ff"/>\n        <stop offset=".5" stop-color="#87ebff"/>\n        <stop offset="1" stop-color="#8569fa"/>\n      </linearGradient>\n      <linearGradient id="paa-setup-lid" x2=".8" y2="1">\n        <stop stop-color="#4263a9"/>\n        <stop offset=".35" stop-color="#183365"/>\n        <stop offset=".7" stop-color="#295197"/>\n        <stop offset="1" stop-color="#3c52a5"/>\n      </linearGradient>\n      <linearGradient id="paa-setup-front" x2=".95" y2=".2">\n        <stop stop-color="#204277"/>\n        <stop offset=".25" stop-color="#152956"/>\n        <stop offset=".93" stop-color="#0b1938"/>\n        <stop offset="1" stop-color="#223e79"/>\n      </linearGradient>\n      <linearGradient id="paa-setup-side">\n        <stop stop-color="#4756b2"/>\n        <stop offset=".08" stop-color="#283979"/>\n        <stop offset=".8" stop-color="#171f4b"/>\n        <stop offset="1" stop-color="#454396"/>\n      </linearGradient>\n      <radialGradient id="paa-setup-aura">\n        <stop stop-color="#3b9dff" stop-opacity=".62"/>\n        <stop offset=".5" stop-color="#206cff" stop-opacity=".25"/>\n        <stop offset="1" stop-color="#2745fa" stop-opacity="0"/>\n      </radialGradient>\n      <linearGradient id="paa-setup-glass" x2=".2" y2="1">\n        <stop stop-color="#a0e5ff"/>\n        <stop offset=".5" stop-color="#4b99ff"/>\n        <stop offset="1" stop-color="#4260ee"/>\n      </linearGradient>\n      <filter id="paa-setup-glow" x="-70%" y="-70%" width="240%" height="240%">\n        <feGaussianBlur stdDeviation="5"/>\n      </filter>\n      <pattern id="paa-setup-mesh" width="5" height="5" patternUnits="userSpaceOnUse">\n        <circle cx="2" cy="2" r="1.35" fill="#07142d"/>\n        <circle cx="2" cy="3" r=".76" fill="#406299"/>\n      </pattern>\n      <path id="paa-setup-plate" d="M118 146Q108 141 119 135L288 54Q300 48 312 54L481 135Q492 141 482 146L312 228Q300 234 288 228Z"/>\n      <g id="paa-setup-blade">\n        <use href="#paa-setup-plate" fill="url(#paa-setup-lid)" stroke="#789bf5"/>\n        <path d="M114 141V183Q114 188 122 192L288 273Q294 276 300 276V231L287 228 119 146Z" fill="url(#paa-setup-front)" stroke="#4875bc"/>\n        <path d="M486 141V183Q486 188 478 192L312 273Q306 276 300 276V231L313 228 481 146Z" fill="url(#paa-setup-side)" stroke="#615fc3"/>\n        <path d="M116 144L288 228Q300 234 312 228L484 144" fill="none" stroke="url(#paa-setup-edge)" stroke-width="2"/>\n        <g transform="matrix(1 .485 0 1 123 157)">\n          <rect width="161" height="27" rx="4" fill="#091b3f" stroke="#4160a0"/>\n          <rect x="29" y="4" width="103" height="19" rx="2" fill="url(#paa-setup-mesh)"/>\n          <path stroke="#62e7fb" stroke-width="3" d="M8 8H21M8 14H18"/>\n          <g fill="#60ffd6">\n            <circle class="pulse" cx="142" cy="9" r="2.3"/>\n            <circle cx="152" cy="9" r="2.3"/>\n          </g>\n          <path d="M140 17H154" stroke="#5376c9" stroke-width="3"/>\n        </g>\n        <g transform="matrix(1 -.485 0 1 314 238)">\n          <rect width="161" height="27" rx="4" fill="#141d49" stroke="#494f9c"/>\n          <rect x="7" y="4" width="102" height="19" fill="url(#paa-setup-mesh)"/>\n          <g fill="#889eff">\n            <rect x="116" y="6" width="3" height="15"/>\n            <rect x="123" y="6" width="3" height="15"/>\n            <rect x="130" y="6" width="3" height="15"/>\n          </g>\n          <path stroke="#ae9aff" stroke-width="4" d="M140 13H154"/>\n        </g>\n        <path class="lightline" d="M120 191L288 273Q300 279 312 273L480 191" stroke="url(#paa-setup-edge)" stroke-width="2.5" fill="none"/>\n      </g>\n    </defs>\n    <ellipse cx="300" cy="324" rx="296" ry="136" fill="url(#paa-setup-aura)"/>\n    <g class="ground" fill="none" stroke="#699fee" stroke-opacity=".46">\n      <ellipse cx="300" cy="331" rx="277" ry="104" stroke-dasharray="2 7"/>\n      <ellipse cx="300" cy="331" rx="242" ry="89" stroke-opacity=".36"/>\n      <path d="M64 367Q114 416 240 418M360 418Q486 416 536 367"/>\n      <g transform="translate(0 201) scale(1 .37)">\n        <circle class="disc" cx="300" cy="350" r="265" stroke-dasharray="48 21 1 3 2 6 195 8 1 2" stroke-width="3"/>\n      </g>\n    </g>\n    <g class="machine">\n      <g class="unit low">\n        <use href="#paa-setup-plate" y="152" fill="#478dff" opacity=".6" filter="url(#paa-setup-glow)"/>\n        <use href="#paa-setup-plate" y="140" fill="#0f2152" stroke="url(#paa-setup-edge)"/>\n        <use href="#paa-setup-blade" y="113"/>\n      </g>\n      <g class="unit mid">\n        <use href="#paa-setup-plate" y="115" fill="#438cff" filter="url(#paa-setup-glow)"/>\n        <use href="#paa-setup-blade" y="56"/>\n      </g>\n      <g class="unit top">\n        <use href="#paa-setup-plate" y="58" fill="#5bafff" filter="url(#paa-setup-glow)"/>\n        <use href="#paa-setup-blade"/>\n        <g class="lid" transform="matrix(1 .485 -1 .485 300 55)">\n          <rect x="5" y="5" width="168" height="168" rx="7" stroke="#78b9ff" stroke-opacity=".7" fill="none"/>\n          <g transform="rotate(0 89 89)" fill="none" stroke="#85baff" opacity=".85">\n            <path d="M12 12L40 40M35 18L48 31H63V40M55 12L68 25H72V40M80 13V40M89 7V40M98 13V40M106 40V25L118 13M115 40V31H130L143 18"/>\n            <g fill="#9de6ff">\n              <circle cx="35" cy="18" r="2"/>\n              <circle cx="80" cy="13" r="2"/>\n              <circle cx="118" cy="13" r="2"/>\n            </g>\n          </g>\n          <g transform="rotate(90 89 89)" fill="none" stroke="#85baff" opacity=".85">\n            <path d="M12 12L40 40M35 18L48 31H63V40M55 12L68 25H72V40M80 13V40M89 7V40M98 13V40M106 40V25L118 13M115 40V31H130L143 18"/>\n            <g fill="#9de6ff">\n              <circle cx="35" cy="18" r="2"/>\n              <circle cx="80" cy="13" r="2"/>\n              <circle cx="118" cy="13" r="2"/>\n            </g>\n          </g>\n          <g transform="rotate(180 89 89)" fill="none" stroke="#85baff" opacity=".85">\n            <path d="M12 12L40 40M35 18L48 31H63V40M55 12L68 25H72V40M80 13V40M89 7V40M98 13V40M106 40V25L118 13M115 40V31H130L143 18"/>\n            <g fill="#9de6ff">\n              <circle cx="35" cy="18" r="2"/>\n              <circle cx="80" cy="13" r="2"/>\n              <circle cx="118" cy="13" r="2"/>\n            </g>\n          </g>\n          <g transform="rotate(270 89 89)" fill="none" stroke="#85baff" opacity=".85">\n            <path d="M12 12L40 40M35 18L48 31H63V40M55 12L68 25H72V40M80 13V40M89 7V40M98 13V40M106 40V25L118 13M115 40V31H130L143 18"/>\n            <g fill="#9de6ff">\n              <circle cx="35" cy="18" r="2"/>\n              <circle cx="80" cy="13" r="2"/>\n              <circle cx="118" cy="13" r="2"/>\n            </g>\n          </g>\n          <rect x="40" y="40" width="98" height="98" rx="10" fill="#14295c" stroke="#79aaff" stroke-width="2"/>\n          <rect x="47" y="47" width="84" height="84" rx="9" stroke="#5290ff" fill="#3457b5"/>\n        </g>\n        <g transform="matrix(1 .485 -1 .485 300 43)">\n          <rect x="50" y="50" width="78" height="78" rx="10" class="live" fill="#4acaff" filter="url(#paa-setup-glow)"/>\n          <rect x="50" y="50" width="78" height="78" rx="9" stroke="#b2edff" stroke-width="2" fill="url(#paa-setup-glass)"/>\n          <rect x="55" y="55" width="68" height="68" rx="6" fill="none" stroke="#d1f7ff" opacity=".5"/>\n          <g fill="none" stroke="#eefcff" stroke-linecap="round" stroke-width="5">\n            <path d="M70 74L89 65 108 74 89 84Z" fill="#eafcff"/>\n            <path d="M70 88L89 98 108 88M70 102L89 112 108 102"/>\n          </g>\n        </g>\n      </g>\n      <g class="scan">\n        <use href="#paa-setup-plate" y="100" fill="#63e2ff" opacity=".4" filter="url(#paa-setup-glow)"/>\n        <use href="#paa-setup-plate" y="100" stroke="#acfbff" fill="#4cceff" fill-opacity=".22" stroke-width="2"/>\n      </g>\n    </g>\n  </svg>\n</button>\n';

// src/setup-desk.js
var headings = {
  login: "\u8FDE\u63A5\u8BBE\u7F6E",
  report: "\u73AF\u5883\u68C0\u6D4B",
  workspace: "\u521D\u59CB\u5316\u5DE5\u4F5C\u533A",
  l3: "L3 \u73AF\u5883\u521D\u59CB\u5316\u5411\u5BFC",
  manage: "\u8FDE\u63A5\u7BA1\u7406",
  agent: "L3 \u667A\u80FD\u52A9\u624B",
  python: "\u672C\u5730 Python \u8FD0\u884C\u65F6"
};
function mountDesk(panel, { signal, connectionLabels: connectionLabels2 }, onOpen) {
  const find = (selector) => panel.querySelector(selector);
  const root = find(".setup-view");
  const desk = find(".setup-desk");
  const sheet = find(".setup-sheet");
  const scroll = find(".setup-scroll");
  const heading = find("#setup-heading");
  const assembly = find(".assembly");
  assembly.insertAdjacentHTML("afterbegin", setup_rack_default2);
  const server = find(".rack");
  const panes = panel.querySelectorAll("[data-pane]");
  const tabs2 = [...panel.querySelectorAll("[data-tab]")];
  const next = find("[data-next-tab]");
  const steps2 = [...panel.querySelectorAll("[data-jump]")];
  const triggers = panel.querySelectorAll("[data-open], [data-jump]");
  const status = find("[role=status]");
  const notices = find(".setup-notices");
  let current, previous, tab = 0;
  function select(name) {
    tab = tabs2.findIndex((button) => button.dataset.tab === name);
    for (const button of tabs2) button.setAttribute("aria-pressed", String(button.dataset.tab === name));
    for (const fields2 of panel.querySelectorAll("[data-fields]")) fields2.hidden = fields2.dataset.fields !== name;
    next.hidden = tab === tabs2.length - 1;
    scroll.scrollTop = 0;
  }
  for (const button of tabs2) button.onclick = () => select(button.dataset.tab);
  next.onclick = () => select(tabs2[tab + 1].dataset.tab);
  select("ssh");
  function syncOverlay() {
    desk.inert = Boolean(current && root.clientWidth <= 1100);
  }
  const observer = new ResizeObserver(syncOverlay);
  observer.observe(root);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  function open(name, focus) {
    if (!current && name) previous = panel.getRootNode().activeElement;
    current = name;
    const visible = Boolean(name);
    sheet.inert = !visible;
    root.classList.toggle("sheet-open", visible);
    syncOverlay();
    for (const pane of panes) pane.hidden = pane.dataset.pane !== name;
    for (const button of steps2) button.setAttribute("aria-current", button.dataset.jump === name ? "step" : "false");
    for (const [key, selector] of [["python", ".node.left"], ["agent", ".node.right"], ["manage", "[data-manage]"]]) {
      const button = find(selector);
      button.classList.toggle("active", key === name);
      button.setAttribute("aria-expanded", String(key === name));
    }
    server.classList.toggle("active", name === "workspace");
    if (!visible) {
      notices.append(status);
      if (previous && panel.contains(previous)) previous.focus({ preventScroll: true });
      previous = null;
      return;
    }
    const step = steps2.findIndex((button) => button.dataset.jump === name);
    find("[data-kicker]").textContent = step === -1 ? "\u670D\u52A1\u5668\u73AF\u5883" : `\u73AF\u5883\u914D\u7F6E \xB7 \u7B2C ${step + 1} / 4 \u6B65`;
    heading.textContent = headings[name];
    if (name === "login") select(focus?.closest("[data-fields]")?.dataset.fields || "ssh");
    if (["login", "workspace", "report", "manage"].includes(name)) scroll.prepend(status);
    else notices.append(status);
    scroll.scrollTop = 0;
    onOpen(name);
    const target = focus || (name === "login" ? find("[name=host]") : name === "report" && find("[data-report]").hidden ? find("[data-inspect]") : null);
    const destination = target && !target.matches(":disabled") && !target.closest("[hidden]") ? target : heading;
    destination.focus({ preventScroll: true });
  }
  function close() {
    if (current) open(null);
  }
  for (const button of triggers) button.onclick = () => open(button.dataset.open || button.dataset.jump);
  for (const button of panel.querySelectorAll("[data-edit-login]")) button.onclick = () => open("login");
  find("[data-ai-toggle]").onclick = () => open("agent");
  find("[data-manage]").onclick = () => open("manage");
  find("[data-close-setup]").onclick = find(".setup-veil").onclick = close;
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && current && !event.defaultPrevented) {
      event.stopPropagation();
      close();
    }
  }, { signal });
  server.onpointermove = (event) => {
    if (event.pointerType !== "mouse") return;
    const r = server.getBoundingClientRect();
    server.style.setProperty("--pitch", `${(0.5 - (event.clientY - r.top) / r.height) * 11}deg`);
    server.style.setProperty("--yaw", `${((event.clientX - r.left) / r.width - 0.5) * 16}deg`);
  };
  server.onpointerleave = () => {
    server.style.removeProperty("--pitch");
    server.style.removeProperty("--yaw");
  };
  function connection(config) {
    const badge = find("[data-state-badge]");
    const state2 = config.paused ? "disconnected" : config.connection || "unchecked";
    badge.hidden = !config.host;
    badge.dataset.state = state2;
    badge.textContent = connectionLabels2[state2] || "\u5F85\u68C0\u6D4B";
    assembly.classList.toggle("hold", state2 !== "connected");
  }
  function equipment(config, inspection, changed, operation, s0) {
    const { agent, ai } = config;
    const managed = agent?.engine === "agh";
    const saved = managed ? agent.owner && agent.ready : ai?.saved;
    const state2 = find("[data-agent-state]");
    state2.dataset.ready = String(Boolean(saved));
    state2.textContent = managed && !agent.owner ? "\u4EC5\u6240\u6709\u8005\u53EF\u7528" : saved ? "\u5DF2\u4FDD\u5B58" : "\u5F85\u914D\u7F6E";
    const caption2 = find("[data-agent-caption]");
    if (managed && saved && agent.model) caption2.replaceChildren(raw(agent.model));
    else caption2.textContent = managed ? "AGH \u6A21\u578B" : agent || ai || config.opencode ? "OpenCode" : "\u672A\u68C0\u6D4B\u5230";
    const title = find("[data-hardware]");
    const subtitle = find("[data-runtime]");
    const running = operation || s0?.phase === "running";
    assembly.classList.toggle("running", Boolean(running));
    title.parentElement.dataset.open = operation ? operation.pane : s0 ? "l3" : "report";
    if (operation || s0) {
      title.textContent = operation?.title || s0.title;
      subtitle.textContent = operation ? "\u8BF7\u7A0D\u5019\u2026" : "L3 \u73AF\u5883\u5411\u5BFC";
      return;
    }
    const inventory2 = !changed && !config.paused && config.connection !== "error" && inspection;
    if (!inventory2) {
      title.textContent = config.paused ? "\u5DF2\u65AD\u5F00" : config.host ? "GPU \u670D\u52A1\u5668" : config.configured ? "AGH \u672C\u673A" : "\u8FDE\u63A5 SGLang \u670D\u52A1\u5668";
      subtitle.textContent = config.paused ? "\u8BF7\u5148\u91CD\u65B0\u8FDE\u63A5\u670D\u52A1\u5668\u3002" : changed ? "\u8349\u7A3F\u672A\u751F\u6548" : "\u73AF\u5883\u68C0\u6D4B";
    } else {
      const names2 = /* @__PURE__ */ new Map();
      for (const gpu of inventory2.gpus) names2.set(gpu.name, (names2.get(gpu.name) || 0) + 1);
      if (names2.size) title.replaceChildren(raw([...names2].map(([name, n]) => `${name} \xD7 ${n}`).join(" \xB7 ")));
      else title.textContent = "\u672A\u68C0\u6D4B\u5230\u663E\u5361";
      subtitle.replaceChildren("SGLang \xB7 ", inventory2.version ? raw(inventory2.version) : "\u672A\u8BC6\u522B\u7248\u672C");
    }
  }
  return { open, close, connection, equipment, get current() {
    return current;
  } };
}

// src/l3-view.js
function mountL3(panel, { request, settings, isVisible, signal }, { showChecks: showChecks3, lock, activated, activity }) {
  const find = (selector) => panel.querySelector(selector);
  const body = find("#l3-body"), inputs = find("[data-inputs]"), edit = find("[data-edit-resources]");
  const model = find("[name=model]"), cards = find("[data-cards]"), port = find("[name=l3Port]");
  const nsys = find("[name=nsys]"), check = find("[data-l3-check]");
  const results3 = find("[data-results]"), preview = find("[data-preview]"), job = find("[data-job]");
  const activate = find("[data-activate]"), reload = find("[data-reload]"), retry = find("[data-retry]");
  let revision, timer, datasetId, plan, approval, epoch = 0, pending2 = false, live2 = false;
  const current = (token) => token === epoch && !signal.aborted && !body.hidden && isVisible() && settings().revision === revision;
  const stop = () => clearTimeout(timer);
  signal.addEventListener("abort", stop, { once: true });
  function notice(text2 = "", error = false) {
    const message = find("[data-message]");
    message.textContent = text2;
    message.hidden = !text2;
    message.dataset.error = String(error);
  }
  function invalidate() {
    plan = null;
    preview.hidden = edit.hidden = true;
    results3.replaceChildren();
    check.disabled = !datasetId || !model.value || !cards.querySelector(":checked:enabled");
    notice();
  }
  function clear() {
    stop();
    epoch++;
    live2 = false;
    activity(null);
    approval = null;
    datasetId = void 0;
    inputs.hidden = job.hidden = true;
    invalidate();
  }
  function sync(config, available, busy) {
    if (revision !== config.revision || !available || busy && !pending2) {
      if (!body.hidden) {
        clear();
        body.hidden = true;
      }
      model.replaceChildren();
      cards.replaceChildren();
      nsys.value = "";
      port.value = port.defaultValue;
    }
    revision = config.revision;
    const hint = find("[data-hint]");
    if (!config.paused && available && config.configured) hint.replaceChildren("L3 \u5DF2\u542F\u7528 \xB7 \u5F53\u524D\u53C2\u8003\u5B9E\u9A8C\uFF1A", raw(config.reference));
    else hint.textContent = config.paused ? "\u5DF2\u65AD\u5F00\u8FDE\u63A5\u3002\u91CD\u65B0\u8FDE\u63A5\u540E\u53EF\u7EE7\u7EED\u4F7F\u7528\u5DE5\u4F5C\u533A\u3002" : !available ? "\u8BF7\u5148\u68C0\u6D4B\u5E76\u521D\u59CB\u5316 SSH \u5DE5\u4F5C\u533A\uFF0C\u6216\u6062\u590D\u5DF2\u751F\u6548\u7684\u914D\u7F6E\u3002L1 / L2 \u65E0\u9700\u6B64\u6B65\u3002" : "\u9996\u6B21\u4F7F\u7528\u65E0\u9700\u624B\u5199\u7AD9\u70B9\u6587\u4EF6\u3002\u9009\u62E9\u6A21\u578B\u4E0E\u663E\u5361\uFF0C\u68C0\u67E5\u4F9D\u8D56\uFF0C\u786E\u8BA4\u5192\u70DF\u540E\u518D\u5C01\u5B58 S0\u3002\u5DF2\u6709\u4EFB\u52A1\u53EF\u6253\u5F00\u5411\u5BFC\u67E5\u770B\u8FDB\u5EA6\u3002";
    find("[data-server]").textContent = `SSH \xB7 ${config.host}:${config.port} \xB7 ${config.workspace}`;
  }
  function inventory2({ models, gpus, source, python, sourceIssue, datasets }) {
    datasetId = datasets?.find((item) => item.builtin)?.id;
    const selected = model.value;
    const ready = models.filter((item) => item.ready && validModel(item.path) && validPosixPath(item.path));
    model.replaceChildren(
      new Option(ready.length ? "\u8BF7\u9009\u62E9\u6A21\u578B\u76EE\u5F55" : "\u672A\u68C0\u6D4B\u5230\u53EF\u7528\u6A21\u578B", ""),
      ...ready.map((item) => {
        const option = new Option([item.path, item.quant].filter(Boolean).join(" \xB7 "), item.path);
        option.translate = false;
        return option;
      })
    );
    if (ready.some((item) => item.path === selected)) model.value = selected;
    model.disabled = !ready.length;
    cards.replaceChildren(...gpus.toSorted((a, b) => a.index - b.index).map((gpu) => {
      const label2 = document.createElement("label");
      const box2 = document.createElement("input");
      box2.type = "checkbox";
      box2.value = gpu.index;
      box2.disabled = gpu.busy;
      const description = document.createElement("span");
      description.append(raw(`#${gpu.index} \xB7 ${gpu.name}`), " \xB7 ", gpu.busy ? "\u5360\u7528\u4E2D" : `\u7A7A\u95F2 ${gpu.freeMiB} MiB`);
      label2.append(box2, description);
      return label2;
    }));
    find("[data-environment]").replaceChildren(
      "Python\uFF1A",
      python ? raw(python) : "\u672A\u68C0\u6D4B\u5230",
      " \xB7 ",
      "\u6E90\u7801\uFF1A",
      source?.pythonPath ? raw(source.pythonPath) : "\u672A\u68C0\u6D4B\u5230",
      " \xB7 ",
      "Git\uFF1A",
      source?.commit || "\u63D0\u4EA4\u672A\u77E5"
    );
    const availability2 = find("[data-availability]");
    availability2.replaceChildren();
    if (sourceIssue?.message) availability2.append(sourceIssue.message, " ");
    if (!datasetId) availability2.append("\u672A\u627E\u5230\u5185\u7F6E GSM8K-1319\uFF0C\u8BF7\u68C0\u67E5\u63D2\u4EF6\u7248\u672C\u5E76\u5237\u65B0\u8D44\u6E90\u3002", " ");
    if (!ready.length) availability2.append("\u6CA1\u6709\u53EF\u7528\u6A21\u578B\uFF0C\u8BF7\u5728\u7B2C 1 \u6B65\u6307\u5B9A\u5305\u542B\u6743\u91CD\u548C\u5206\u8BCD\u5668\u7684\u89C4\u8303\u6A21\u578B\u76EE\u5F55\u5E76\u91CD\u65B0\u521D\u59CB\u5316\u3002", " ");
    if (!gpus.some((gpu) => !gpu.busy)) availability2.append("\u6CA1\u6709\u7A7A\u95F2\u663E\u5361\uFF0C\u8BF7\u6838\u5BF9 nvidia-smi \u6216\u7B49\u5F85\u8D44\u6E90\u91CA\u653E\u540E\u5237\u65B0\u3002");
    inputs.hidden = false;
    invalidate();
  }
  function renderJob(data) {
    const { status, id, seal, reference, requests: requests2, zeroErrors, outputLengthsOk } = data;
    const { phase, title } = describeS0(data, settings());
    live2 = phase === "running";
    activity({ phase, title });
    const reviewed = status === "review" || status === "sealed";
    approval = phase === "review" || phase === "sealed" ? { id, seal } : null;
    find("[data-step]").textContent = live2 ? `${title} \xB7 \u8BF7\u6682\u7F13\u5347\u7EA7\u63D2\u4EF6` : title;
    const evidence = [];
    function line(...parts) {
      if (evidence.length) evidence.push("\n");
      evidence.push(...parts);
    }
    if (data.model) line(raw(data.model), ` \xB7 GPU ${data.gpus} \xB7 `, `\u7AEF\u53E3 ${data.port}`);
    if (reviewed) line(
      `\u8BF7\u6C42\u6570\uFF1A${requests2 ?? "\u672A\u77E5"}`,
      " \xB7 ",
      zeroErrors ? "\u96F6\u9519\u8BEF" : "\u9519\u8BEF\u68C0\u67E5\u672A\u901A\u8FC7",
      " \xB7 ",
      outputLengthsOk ? "\u8F93\u51FA\u957F\u5EA6\u901A\u8FC7" : "\u8F93\u51FA\u957F\u5EA6\u672A\u901A\u8FC7"
    );
    if (data.site) line("\u7AD9\u70B9\uFF1A", raw(data.site));
    if (reference) line("\u53C2\u8003\u5B9E\u9A8C\uFF1A", raw(reference));
    if (seal) line("S0 SHA-256\uFF1A", raw(seal));
    if (data.log) line("\u670D\u52A1\u5668\u65E5\u5FD7\uFF1A", raw(data.log));
    find("[data-evidence]").replaceChildren(...evidence);
    find("[data-reason]").hidden = !data.reason;
    find("[data-reason]").textContent = data.reason || "";
    retry.hidden = live2;
    activate.hidden = find("[data-confirm]").hidden = !approval;
    activate.textContent = phase === "sealed" ? "\u91CD\u8BD5\u542F\u7528 L3" : "\u786E\u8BA4\u5C01\u5B58 S0 \u5E76\u542F\u7528 L3";
    job.hidden = false;
    if (live2 && !document.hidden) timer = setTimeout(poll, 3e3);
  }
  async function load(path) {
    if (path === "poll") stop();
    else clear();
    const token = epoch;
    reload.disabled = true;
    try {
      if (path !== "resources") {
        if (!live2) notice("\u6B63\u5728\u8BFB\u53D6 S0 \u72B6\u6001\u2026");
        const data = await request("/l3/status");
        if (!current(token)) return;
        notice();
        if (data.status !== "idle") return renderJob(data);
        activity(null);
        live2 = false;
        job.hidden = true;
      }
      notice("\u6B63\u5728\u8BFB\u53D6\u670D\u52A1\u5668\u6A21\u578B\u4E0E\u663E\u5361\u5360\u7528\u2026");
      const info = await request("/l3/resources");
      if (current(token)) inventory2(info);
    } catch (error) {
      if (current(token)) {
        live2 = false;
        activity(null);
        if (path === "poll") job.hidden = true;
        notice(`${error.message} \u8BF7\u5237\u65B0\u72B6\u6001\u4E0E\u8D44\u6E90\u3002`, true);
      }
    } finally {
      if (token === epoch) reload.disabled = false;
    }
  }
  function poll() {
    if (live2 && !reload.disabled && current(epoch) && !document.hidden) void load("poll");
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    else poll();
  }, { signal });
  function show() {
    if (pending2 || !body.hidden) return;
    body.hidden = false;
    void load("status");
  }
  function leave() {
    if (body.hidden) return;
    clear();
    body.hidden = true;
  }
  function renderPlan({ ready, checks, planHash, preview: data }, selection) {
    showChecks3(results3, checks);
    if (!ready) {
      notice("\u8BF7\u6309\u4E0B\u65B9\u68C0\u6D4B\u7ED3\u679C\u8865\u9F50\u4F9D\u8D56\uFF0C\u518D\u91CD\u65B0\u68C0\u67E5\u3002", true);
      results3.scrollIntoView({ block: "nearest" });
      return;
    }
    find("[data-plan]").replaceChildren(
      "\u6A21\u578B\uFF1A",
      raw(`${data.model} \xB7 ${data.quant} \xB7 GPU ${data.gpus}`),
      " \xB7 ",
      `\u7AEF\u53E3 ${data.port}`,
      "\n",
      "Python\uFF1A",
      raw(data.python),
      "\n",
      "\u6E90\u7801\uFF1A",
      raw(data.sourcePath),
      "\n",
      "nsys\uFF1A",
      raw(data.nsys),
      "\n",
      "\u5185\u7F6E GSM8K-1319 \xB7 SHA-256\uFF1A",
      raw(selection.datasetId),
      "\n",
      "\u57FA\u51C6\uFF1A",
      raw(data.benchmark),
      "\n",
      "\u542F\u52A8\u53C2\u6570\uFF1A",
      raw(data.serverArgs.map((arg) => JSON.stringify(arg)).join(" "))
    );
    plan = { ...selection, planHash };
    inputs.hidden = true;
    preview.hidden = edit.hidden = false;
    preview.scrollIntoView({ block: "nearest" });
  }
  async function post(action2, payload) {
    if (pending2 || !payload || !current(epoch)) return;
    pending2 = true;
    stop();
    lock(true);
    body.inert = true;
    const token = ++epoch;
    if (action2 !== "activate") invalidate();
    activity({ phase: "running", title: { check: "\u68C0\u67E5\u4F9D\u8D56", start: "\u542F\u52A8\u5192\u70DF", activate: "\u5C01\u5B58 S0" }[action2] });
    notice({ check: "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u3001\u540C\u6B65 GSM8K \u5E76\u68C0\u67E5\u4F9D\u8D56\uFF08\u542B\u6267\u884C ninja --version\uFF09\u2026", start: "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u6216\u521B\u5EFA S0 \u4EFB\u52A1\u2026", activate: "\u6B63\u5728\u590D\u6838 S0\u3001\u5C01\u5B58\u5E76\u542F\u7528\u7AD9\u70B9\u2026" }[action2]);
    try {
      const result = await request(`/l3/${action2}`, { method: "POST", body: payload });
      if (!current(token)) return;
      notice();
      if (action2 === "check") renderPlan(result, payload);
      else if (action2 === "start") {
        inputs.hidden = true;
        renderJob(result);
      } else activated(result);
    } catch (error) {
      if (!current(token)) return;
      if (action2 !== "check") clear();
      notice(action2 === "check" ? error.message : `${error.message} \u8BF7\u5237\u65B0\u72B6\u6001\u4E0E\u8D44\u6E90\uFF0C\u6838\u5BF9\u4EFB\u52A1\u540E\u518D\u64CD\u4F5C\u3002`, true);
    } finally {
      pending2 = body.inert = false;
      if (current(token) && !live2 && job.hidden) activity(null);
      if (!signal.aborted) lock(false);
    }
  }
  edit.onclick = () => {
    inputs.hidden = false;
    edit.hidden = true;
    model.focus();
  };
  reload.onclick = () => load("status");
  retry.onclick = () => load("resources");
  inputs.oninput = invalidate;
  check.onclick = () => {
    const invalid = nsys.value && (!validPosixPath(nsys.value) || /[\p{Cf}\p{Cs}\p{Zl}\p{Zp}]|\/$/u.test(nsys.value));
    validity(nsys, invalid ? "\u8BF7\u586B\u5199\u89C4\u8303\u7684 Linux \u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u672B\u5C3E\u4E0D\u52A0 /\u3002" : "");
    if (!nsys.reportValidity() || !port.reportValidity()) return;
    const gpus = [...cards.querySelectorAll(":checked:enabled")].map((card) => card.value).join(",");
    void post("check", { model: model.value, gpus, datasetId, nsys: nsys.value, port: port.valueAsNumber });
  };
  find("[data-start]").onclick = () => post("start", plan);
  activate.onclick = () => post("activate", approval);
  return { sync, show, leave };
}

// src/setup-view.js
var remotePaths = ["python", "sourcePath", "modelPath", "site", "reference", "runs"];
var names = ["host", "user", "port", "key", ...remotePaths];
function element3(tag, text2, className) {
  const node = document.createElement(tag);
  node.textContent = text2;
  if (tag === "code") node.translate = false;
  if (className) node.className = className;
  return node;
}
function showChecks2(container, checks) {
  container.replaceChildren(...checks.map(({ label: label2, ok, detail, optional }) => {
    const row = element3("div", "", "setup-check");
    const state2 = element3("strong", ok ? "\u901A\u8FC7" : optional ? "\u5F85\u914D\u7F6E" : "\u672A\u901A\u8FC7");
    if (optional && !ok) state2.className = "muted";
    else state2.dataset.ok = String(ok);
    row.append(state2, element3("span", label2), element3("span", detail, "muted"));
    return row;
  }));
}
function showLinks(container, links) {
  const total = links && links.files + links.directories + links.repository + links.external;
  container.hidden = !total;
  if (!total) return;
  const { files: files2, directories, repository, external, examples } = links;
  container.querySelector("strong").textContent = `\u6E90\u7801\u68C0\u6D4B\u901A\u8FC7 \xB7 ${total} \u4E2A\u8F6F\u94FE\u63A5\u5DF2\u7EB3\u5165\u5B8C\u6574\u6027\u6821\u9A8C`;
  container.querySelector("[data-counts]").textContent = `\u5305\u5185\u6587\u4EF6 ${files2} \xB7 \u5305\u5185\u76EE\u5F55 ${directories} \xB7 \u4ED3\u5E93\u5185\u5176\u4ED6\u8DEF\u5F84 ${repository} \xB7 \u4ED3\u5E93\u5916 ${external}`;
  const scopes = { package: "\u5305\u5185", repository: "\u4ED3\u5E93\u5185", external: "\u4ED3\u5E93\u5916" };
  container.querySelector("ol").replaceChildren(...examples.slice(0, 5).map(({ path, target, scope, directory }) => {
    const row = element3("li", `${scopes[scope]}${directory ? "\u76EE\u5F55" : "\u6587\u4EF6"} \xB7 `);
    row.append(element3("code", path), " \u2192 ", element3("code", target));
    return row;
  }));
}
function mountLocalPython(card, ctx, node) {
  const state2 = card.querySelector("[data-python-state]");
  const meta = card.querySelector("[data-python-meta]");
  const detail = card.querySelector("[data-python-error]");
  const check = card.querySelector("[data-python-check]");
  const install = card.querySelector("[data-python-install]");
  const label2 = node.querySelector("[data-runtime-label]");
  const caption2 = node.querySelector("[data-python-caption]");
  function update(kind, text2) {
    label2.dataset.state = state2.dataset.state = kind;
    label2.textContent = state2.textContent = text2;
  }
  let epoch = 0;
  async function refresh(prepare = false) {
    const ticket = ++epoch;
    check.disabled = install.disabled = true;
    detail.hidden = true;
    update("pending", prepare ? "\u6B63\u5728\u51C6\u5907\u2026" : "\u68C0\u6D4B\u4E2D\u2026");
    try {
      const info = prepare ? await ctx.request("/runtime/install", { method: "POST" }) : await ctx.request("/runtime/info");
      if (ticket !== epoch || ctx.signal.aborted) return;
      const { platform, python, bytes } = info;
      const message = { ready: "\u5DF2\u5C31\u7EEA", bundled: "\u5185\u7F6E\u5305\u5F85\u5B89\u88C5", missing: "\u672A\u4E0B\u8F7D" }[info.state];
      if (!message) throw Error("\u65E0\u6CD5\u8BFB\u53D6 PAA \u670D\u52A1\u56DE\u6267\u3002");
      update(info.state, message);
      caption2.textContent = `${python} \xB7 ${platform}`;
      meta.textContent = `Python ${python} \xB7 ${platform}` + (info.state === "ready" ? "" : ` \xB7 ${(bytes / 1048576).toFixed(1)}\xA0MiB`);
      install.hidden = info.state === "ready";
      card.querySelector("[data-python-help]").hidden = info.state === "ready";
      install.textContent = info.state === "bundled" ? "\u4ECE\u5185\u7F6E\u5305\u5B89\u88C5" : "\u4E0B\u8F7D\u5E76\u5B89\u88C5";
    } catch (error) {
      if (ticket !== epoch || ctx.signal.aborted) return;
      update("error", prepare ? "\u5B89\u88C5\u672A\u5B8C\u6210" : "\u68C0\u6D4B\u5931\u8D25");
      detail.textContent = error.message;
      detail.hidden = false;
      if (!prepare) {
        caption2.textContent = "";
        meta.textContent = "";
        install.hidden = true;
      }
    } finally {
      if (ticket === epoch) check.disabled = install.disabled = false;
    }
  }
  check.onclick = () => refresh();
  install.onclick = () => refresh(true);
  return refresh;
}
function mountSetup(panel, ctx) {
  panel.innerHTML = setup_view_default2;
  const find = (selector) => panel.querySelector(selector);
  const form = find("form");
  const fields2 = form.elements;
  const report2 = find("[data-report]");
  const status = find('[role="status"]');
  const install = find("[data-install]");
  const approve = find("[data-approve-link]");
  const nextWorkspace = report2.parentElement.querySelector('[data-open="workspace"]');
  const quickCheck = find("[data-quick-check]");
  const inspect = find("[data-inspect]");
  const connection = find("[data-connection]");
  const changes = panel.querySelectorAll("[data-change]");
  const upgrade = find("[data-upgrade-check]"), probe = find("[data-upgrade-result]");
  const checkPython = mountLocalPython(find("[data-local-python]"), ctx, find(".node.left"));
  const steps2 = [...panel.querySelectorAll(".setup-guide li button")];
  const { signal } = ctx;
  let base, inspected, busy = false, changing = false, sharedPaths = "";
  let statusMessage = "";
  let operation, s0, available = false;
  const desk = mountDesk(panel, ctx, (name) => {
    if (name === "agent") ai.sync(ctx.settings(), busy || changing);
    if (name === "l3" && available && !busy && !changing && !ai.pending) l3.show();
  });
  const ai = mountAI(find("[data-ai]"), ctx, {
    refresh,
    saved(settings) {
      ctx.onSaved(settings);
      base = settings;
    }
  });
  const l3 = mountL3(find("[data-l3]"), ctx, {
    showChecks: showChecks2,
    activity(state2) {
      s0 = state2;
      if (base) renderEquipment();
    },
    lock(value2) {
      busy = value2;
      refresh();
    },
    activated(settings) {
      ctx.onSaved(settings);
      fill2(settings);
      inspected = null;
      notify("S0 \u5DF2\u5C01\u5B58\uFF0C\u7AD9\u70B9\u4E0E\u53C2\u8003\u5B9E\u9A8C\u5DF2\u4FDD\u5B58\u3002\u53EF\u76F4\u63A5\u9009\u62E9\u5B9E\u9A8C\u8D44\u6E90\u3002");
    }
  });
  function notify(text2 = "", error = false) {
    statusMessage = text2;
    status.textContent = text2;
    status.hidden = !text2;
    status.dataset.error = String(error);
  }
  function value(config, name) {
    if (name === "runs" && config.managed) return config.requestedRuns || "";
    return String(config[name] ?? (name === "port" ? 22 : ""));
  }
  function dirty() {
    return sharedPaths !== (base.sharedPaths || "") || names.some((name) => fields2[name].value !== value(base, name));
  }
  function validatePaths() {
    validity(fields2.key, keyError(fields2.key.value, base.hostPlatform));
    for (const name of remotePaths) {
      const input = fields2[name];
      validity(input, input.value && !validPosixPath(input.value) ? "\u8BF7\u586B\u5199\u89C4\u8303\u7684 Linux \u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u4E0D\u542B\u53CD\u659C\u7EBF\u3001\u91CD\u590D\u5206\u9694\u7B26\u6216\u76F8\u5BF9\u8DEF\u5F84\u6BB5\u3002" : "");
    }
  }
  function fill2(config) {
    base = config;
    for (const name of names) fields2[name].value = value(config, name);
    sharedPaths = config.managed && config.sourcePath ? config.sharedPaths || "" : "";
    const hint = keyHint(config.hostPlatform);
    fields2.key.placeholder = hint.placeholder;
    fields2.key.title = hint.title;
    find("[data-ssh-help]").textContent = hint.help;
    validatePaths();
  }
  function renderEquipment() {
    const config = ctx.settings();
    const changed = dirty() || base.revision !== config.revision;
    desk.equipment(config, inspected, changed, operation, s0);
    const working2 = operation?.pane || (s0?.phase === "running" ? "l3" : "");
    for (const button of steps2) button.classList.toggle("working", button.dataset.jump === working2);
  }
  function showConnection() {
    const config = ctx.settings();
    desk.connection(config);
    find("[data-upgrade-hint]").hidden = !config.upgradeRequired;
    upgrade.hidden = config.paused || !config.managed;
    if (probe.dataset.revision !== config.revision) probe.textContent = "";
    connection.hidden = !config.host;
    if (connection.hidden) {
      find('[data-change="reconnect"]').hidden = true;
      find("[data-connection-detail]").hidden = true;
      return;
    }
    find('[data-change="disconnect"]').hidden = Boolean(config.paused);
    find('[data-change="reconnect"]').hidden = !config.paused && ["connected", "pending"].includes(config.connection);
    find("[data-delete-row]").hidden = config.mode !== "ssh";
    for (const button of changes) button.disabled = changing || busy || ai.pending;
    const help = config.paused ? "\u5DF2\u6682\u505C\u8FDC\u7A0B\u8BBF\u95EE\u3002\u91CD\u65B0\u8FDE\u63A5\u53EA\u8BFB\u6821\u9A8C\u73AF\u5883\uFF0C\u4E0D\u4F1A\u91CD\u65B0\u90E8\u7F72\u3002" : "SSH \u6309\u9700\u8FDE\u63A5\uFF0C\u65AD\u5F00\u540E\u4FDD\u7559\u914D\u7F6E\u3002";
    find("[data-connection-help]").replaceChildren(config.mode === "inherit" ? "\u4F7F\u7528\u542F\u52A8\u73AF\u5883\u4E2D\u7684 SSH\u3002 " : "", help);
    const detail = find("[data-connection-detail]");
    const reason = config.connection === "error" ? config.connectionDetail || "" : "";
    detail.textContent = reason;
    detail.hidden = !reason || statusMessage === reason;
  }
  async function changeConnection(action2) {
    if (changing || busy || ai.pending || signal.aborted || !ctx.isVisible()) return;
    changing = true;
    operation = { pane: "manage", title: action2 === "reconnect" ? "\u91CD\u65B0\u8FDE\u63A5" : action2 === "disconnect" ? "\u65AD\u5F00\u8FDE\u63A5" : "\u5220\u9664\u914D\u7F6E" };
    notify(action2 === "reconnect" ? "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u6216\u53EA\u8BFB\u6821\u9A8C\u5DF2\u4FDD\u5B58\u7684\u670D\u52A1\u5668\u2026" : "\u8BF7\u5728 AGH \u4E2D\u6838\u5BF9\u5E76\u6279\u51C6\u64CD\u4F5C\u3002");
    refresh();
    try {
      const result = await ctx.request(`/settings/${action2}`, { method: "POST", body: {} });
      if (signal.aborted) return;
      ctx.onSaved(result, true);
      notify(action2 === "delete" ? "\u5DF2\u5220\u9664 SSH \u914D\u7F6E\u3002\u53EF\u91CD\u65B0\u914D\u7F6E\u670D\u52A1\u5668\uFF0C\u6216\u5728\u9AD8\u7EA7\u624B\u52A8\u914D\u7F6E\u4E2D\u9009\u62E9\u7EE7\u627F\u542F\u52A8\u73AF\u5883\u3002" : action2 === "disconnect" ? "\u5DF2\u65AD\u5F00\u8FDE\u63A5\uFF0C\u670D\u52A1\u5668\u914D\u7F6E\u5DF2\u4FDD\u7559\u3002" : result.connection === "pending" ? "SSH \u68C0\u6D4B\u901A\u8FC7\uFF0C\u5DE5\u4F5C\u533A\u5F85\u521D\u59CB\u5316\u3002" : "\u91CD\u65B0\u8FDE\u63A5\u6210\u529F\uFF0C\u5DF2\u6062\u590D\u4F7F\u7528\u4FDD\u5B58\u7684\u914D\u7F6E\u3002");
    } catch (error) {
      if (!signal.aborted) notify(error.message, true);
    } finally {
      changing = false;
      operation = null;
      if (!signal.aborted) refresh();
    }
  }
  function invalidSource() {
    if (!inspected) return false;
    if (inspected.sourceIssue) return true;
    const { source, python } = inspected;
    return source ? !source.pythonPath || !source.fingerprint || !python : Boolean(fields2.sourcePath.value);
  }
  function showSteps(config, changed, current, deepReady, blocked, locked) {
    const saved = !changed && Boolean(config.host);
    const problem = !changed && config.connection === "error";
    const checked = inspected || current;
    const labels = [
      inspected && !saved ? "\u8349\u7A3F" : changed ? "\u7F16\u8F91\u4E2D" : config.paused ? "\u5DF2\u4FDD\u7559" : saved ? "\u5DF2\u4FDD\u5B58" : "\u5F85\u586B\u5199",
      problem ? "\u8FDE\u63A5\u5F02\u5E38" : blocked ? "\u9700\u5904\u7406" : checked ? "\u5DF2\u68C0\u6D4B" : "\u5F85\u68C0\u6D4B",
      current ? "\u5DF2\u5C31\u7EEA" : config.paused && config.ready ? "\u5DF2\u4FDD\u7559" : "\u5F85\u521D\u59CB\u5316",
      deepReady ? "\u5DF2\u542F\u7528" : "\u9009\u586B"
    ];
    const done = [saved || inspected, checked && !blocked && !problem, current, deepReady];
    const next = done.findIndex((value2) => !value2);
    for (const [index, button] of steps2.entries()) {
      button.querySelector("small").textContent = labels[index];
      button.dataset.step = config.paused ? "paused" : index === next ? "current" : done[index] ? "done" : "later";
      button.disabled = locked && operation?.pane !== button.dataset.jump && !(index === 3 && s0);
    }
  }
  function refresh() {
    const config = ctx.settings();
    const changed = dirty() || config.revision !== base.revision;
    const host = find("[data-host]");
    host.translate = !config.host;
    host.textContent = config.host || (config.configured ? "AGH \u672C\u673A" : "\u672A\u914D\u7F6E SSH");
    const currentTarget = find("[data-current]");
    if (config.host) currentTarget.replaceChildren(config.user ? raw(config.user) : "\u9ED8\u8BA4\u7528\u6237", " \xB7 ", `\u7AEF\u53E3 ${config.port || 22}`);
    else currentTarget.textContent = config.configured ? "\u4F7F\u7528\u542F\u52A8\u73AF\u5883" : "\u8FDE\u63A5 SGLang \u670D\u52A1\u5668";
    const release = find("[data-release]");
    release.hidden = !config.release;
    release.title = config.release || "";
    release.textContent = config.release ? `\u7248\u672C ${config.release.slice(0, 12)}` : "";
    const locked = changing || busy || ai.pending;
    find("[data-draft]").hidden = !changed;
    find("[data-reset]").disabled = locked || config.paused;
    quickCheck.disabled = inspect.disabled = locked || config.paused;
    quickCheck.hidden = Boolean(config.paused);
    quickCheck.querySelector("span").textContent = fields2.host.value ? "\u68C0\u6D4B\u73AF\u5883" : "\u914D\u7F6E SSH";
    showConnection();
    renderEquipment();
    form.querySelector("fieldset").disabled = locked || config.paused;
    form.querySelector("[type=submit]").disabled = locked || config.paused;
    find("[data-l3]").inert = ai.pending || changing;
    ai.sync(config, busy || changing);
    find("[data-grants]").hidden = !sharedPaths;
    find("[data-grants] code").textContent = sharedPaths;
    report2.inert = locked;
    for (const link of panel.querySelectorAll("[data-go]")) link.disabled = locked;
    find('[data-go="openServer"]').disabled = locked || config.paused;
    report2.hidden = !inspected;
    const blocked = invalidSource();
    install.disabled = nextWorkspace.disabled = locked || blocked || !inspected || config.paused;
    nextWorkspace.hidden = !inspected;
    inspect.hidden = Boolean(inspected && !blocked);
    find("[data-deploy]").hidden = !inspected;
    find("[data-report-hint]").textContent = config.paused ? "\u8BF7\u5148\u91CD\u65B0\u8FDE\u63A5\u670D\u52A1\u5668\u3002" : !inspected ? "\u53EA\u8BFB\u68C0\u6D4B\uFF0C\u4E0D\u5207\u6362\u670D\u52A1\u5668" : changed ? "\u8349\u7A3F\u672A\u751F\u6548" : "";
    const current = !config.paused && !changed && config.managed && config.ready && config.host && !blocked && (!inspected || inspected.deployment.ready && config.release === inspected.deployment.release && config.sourceHash === inspected.source?.fingerprint);
    const deepReady = current && config.configured && (!inspected || inspected.deepReady);
    showSteps(config, changed, current, deepReady, blocked, locked);
    available = Boolean(current);
    const savedWorkspace = find("[data-saved-workspace]");
    savedWorkspace.hidden = Boolean(inspected || !current || !config.workspace);
    savedWorkspace.textContent = savedWorkspace.hidden ? "" : config.workspace;
    l3.sync(config, current, busy);
    find("[data-install-note]").textContent = config.paused ? "\u8BF7\u5148\u91CD\u65B0\u8FDE\u63A5\u670D\u52A1\u5668\u3002" : !inspected ? "\u8BF7\u5148\u68C0\u6D4B\u73AF\u5883\u3002" : inspected.sourceIssue ? "\u6E90\u7801\u68C0\u6D4B\u672A\u901A\u8FC7\uFF0C\u8BF7\u67E5\u770B\u8F6F\u94FE\u63A5\u8BE6\u60C5\u3002" : blocked ? "\u65E0\u6CD5\u786E\u8BA4\u6307\u5B9A\u6E90\u7801\u6216 Python\uFF0C\u8BF7\u6838\u5BF9\u8DEF\u5F84\u540E\u91CD\u65B0\u68C0\u6D4B\u3002" : current ? "\u5DF2\u751F\u6548\uFF0C\u53EF\u91CD\u65B0\u521D\u59CB\u5316\u3002" : "\u5B8C\u6210\u540E\u5C06\u4FDD\u5B58\u914D\u7F6E\u5E76\u5207\u6362\u5230\u6B64\u670D\u52A1\u5668\u3002";
  }
  function invalidate(message, config) {
    if (config) fill2(config);
    else sharedPaths = "";
    validatePaths();
    inspected = null;
    notify(message);
    refresh();
  }
  function item(title, detail, choice) {
    const row = element3("div", "", "setup-item");
    const heading = element3("strong", title || "\u672A\u77E5\u6A21\u578B");
    if (title) heading.translate = false;
    const note = element3("p", "", "muted");
    note.append(...detail);
    row.append(heading, note);
    if (choice) {
      const button = element3("button", "\u586B\u5165\u8DEF\u5F84", "text-button");
      button.onclick = () => {
        if (busy) return;
        if (choice.python) fields2.python.value = choice.python;
        if (choice.sourcePath) fields2.sourcePath.value = choice.sourcePath;
        if (choice.modelPath) fields2.modelPath.value = choice.modelPath;
        invalidate("\u5DF2\u586B\u5165\u68C0\u6D4B\u5230\u7684\u8DEF\u5F84\uFF0C\u8BF7\u91CD\u65B0\u68C0\u6D4B\u73AF\u5883\u3002");
        desk.open("login", fields2.modelPath);
      };
      row.append(button);
    }
    return row;
  }
  function showIssue(issue) {
    const box2 = find("[data-source-issue]");
    box2.hidden = !issue;
    if (!issue) return;
    const { kind, message, path, target, pythonPath } = issue;
    const external = kind === "external";
    box2.querySelector("strong").textContent = external ? "\u4ED3\u5E93\u5916\u5171\u4EAB\u6E90\u7801 \xB7 \u7B49\u5F85\u6388\u6743" : "\u6E90\u7801\u68C0\u6D4B\u672A\u901A\u8FC7";
    find("[data-reason]").textContent = message;
    find("[data-import]").textContent = pythonPath;
    find("[data-link]").textContent = path;
    find("[data-link-target]").textContent = target;
    const paths2 = sharedPaths ? sharedPaths.split("\n") : [];
    let reason = "";
    if (!external) reason = "\u8BF7\u4FEE\u590D\u8F6F\u94FE\u63A5\u6216\u9009\u62E9\u5176\u4ED6\u6E90\u7801\u76EE\u5F55\u540E\u91CD\u65B0\u68C0\u6D4B\u3002";
    else if (!validPosixPath(pythonPath) || !validPosixPath(target) || target.endsWith("/"))
      reason = "\u65E0\u6CD5\u6388\u6743\u8BE5\u8DEF\u5F84\uFF0C\u8BF7\u4F7F\u7528\u89C4\u8303\u7684 Linux \u7EDD\u5BF9\u8DEF\u5F84\uFF0C\u6BCF\u6761\u4E0D\u8D85\u8FC7 512 \u4E2A\u5B57\u7B26\u3002";
    else if (sharedPaths && (fields2.sourcePath.value !== pythonPath || paths2.includes(target)))
      reason = "\u6E90\u7801\u8DEF\u5F84\u6216\u6388\u6743\u4FE1\u606F\u5DF2\u53D8\u5316\uFF0C\u8BF7\u6E05\u9664\u8349\u7A3F\u6388\u6743\u540E\u91CD\u65B0\u68C0\u6D4B\u3002";
    else if (paths2.length >= 8 || sharedPaths.length + 1 + target.length > 2048)
      reason = "\u4ED3\u5E93\u5916\u8DEF\u5F84\u6700\u591A\u6388\u6743 8 \u6761\uFF0C\u603B\u957F\u4E0D\u8D85\u8FC7 2048 \u4E2A\u5B57\u7B26\u3002\u8BF7\u6574\u7406\u5171\u4EAB\u6E90\u7801\u540E\u91CD\u65B0\u68C0\u6D4B\u3002";
    approve.hidden = Boolean(reason);
    find("[data-advice]").textContent = reason || "\u5C1A\u672A\u8BFB\u53D6\u6B64\u76EE\u6807\u3002\u6388\u6743\u540E\u5C06\u8BFB\u53D6\u8BE5\u6587\u4EF6\u6216\u76EE\u5F55\u5185\u5BB9\uFF0C\u8C03\u4F18\u4E0E L3 \u5192\u70DF\u53EF\u80FD\u6267\u884C\u5176\u4E2D\u7684\u4EE3\u7801\u3002\u4EC5\u5728\u4FE1\u4EFB\u6B64\u8DEF\u5F84\u65F6\u6388\u6743\uFF0C\u521D\u59CB\u5316\u540E\u5C06\u4FDD\u5B58\u6388\u6743\u3002";
  }
  function display(result) {
    const { deployment, gpus, services, models, source } = result;
    find("[data-version]").replaceChildren("SGLang \xB7 ", result.version ? raw(result.version) : "\u672A\u8BC6\u522B\u7248\u672C");
    find("[data-target]").replaceChildren(
      "Python\uFF1A",
      result.python ? raw(result.python) : "\u672A\u8BC6\u522B",
      " \xB7 ",
      "\u6A21\u578B\uFF1A",
      result.modelPath ? raw(result.modelPath) : "\u672A\u9009\u62E9"
    );
    const detail = find("[data-source]");
    detail.hidden = !source;
    if (source) {
      const dirty2 = source.dirty == null ? "\u4FEE\u6539\u72B6\u6001\u672A\u77E5" : source.dirty ? "\u6E90\u7801\u5305\u6709\u4FEE\u6539" : "\u6E90\u7801\u5305\u65E0\u4FEE\u6539";
      detail.replaceChildren(
        source.kind === "editable" ? "\u53EF\u7F16\u8F91\u5B89\u88C5\uFF08editable\uFF09\uFF1A" : "\u6E90\u7801\uFF08source\uFF09\uFF1A",
        raw(source.root),
        " \xB7 ",
        "Python \u5BFC\u5165\u76EE\u5F55\uFF1A",
        raw(source.pythonPath),
        " \xB7 ",
        "Git\uFF1A",
        source.commit || "\u63D0\u4EA4\u672A\u77E5",
        " \xB7 ",
        dirty2
      );
    }
    showLinks(find("[data-links]"), source?.links);
    showIssue(result.sourceIssue);
    if (!result.sourceIssue) sharedPaths = source?.sharedPaths || "";
    find("[data-benchmark]").replaceChildren(
      "L1 / L2 \xB7 ",
      result.tunable ? "\u53EF\u8C03\u4F18" : "\u6682\u4E0D\u53EF\u8C03\u4F18",
      " \xB7 ",
      "\u57FA\u51C6\u6A21\u5757\uFF1A",
      result.benchmark ? raw(result.benchmark) : "\u672A\u68C0\u6D4B\u5230"
    );
    showChecks2(find("[data-checks]"), result.checks);
    find("[data-gpus]").replaceChildren(...gpus.map((gpu) => item(
      `#${gpu.index} \xB7 ${gpu.name}`,
      [gpu.busy ? "\u5360\u7528\u4E2D" : "\u7A7A\u95F2", ` \xB7 ${gpu.freeMiB} / ${gpu.totalMiB} MiB`]
    )));
    find("[data-services]").replaceChildren(...services.map((service2) => {
      const detail2 = [`TP ${service2.tp ?? "\u672A\u77E5"}`, " \xB7 ", service2.python ? raw(service2.python) : "\u672A\u8BC6\u522B Python"];
      if (service2.sourcePath) detail2.push(" \xB7 ", "\u6E90\u7801\uFF1A", raw(service2.sourcePath));
      return item(
        service2.modelPath,
        detail2,
        service2.modelPath?.startsWith("/") ? service2 : service2.sourcePath && { python: service2.python, sourcePath: service2.sourcePath }
      );
    }));
    find("[data-models]").replaceChildren(...models.map((model) => item(
      model.name,
      [raw(model.path), " \xB7 ", model.quant ? raw(model.quant) : "\u91CF\u5316\u672A\u77E5", " \xB7 ", model.ready ? "\u53EF\u9009" : model.reason || "\u4E0D\u53EF\u7528"],
      model.ready && { modelPath: model.path }
    )));
    find("[data-deployment]").textContent = deployment.ready ? "\u90E8\u7F72\u68C0\u67E5\u901A\u8FC7" : "\u672A\u90E8\u7F72\u6216\u9700\u4FEE\u590D";
    find("[data-workspace]").textContent = deployment.workspace || "~/.agh/paa/";
    showChecks2(find("[data-deploy-checks]"), deployment.checks);
    inspected = result;
  }
  async function perform(save) {
    if (changing || busy || ai.pending || signal.aborted || ctx.settings().paused || save && (!inspected || invalidSource())) return;
    validatePaths();
    const invalid = form.querySelector("input:invalid");
    if (invalid) {
      desk.open("login", invalid);
      invalid.reportValidity();
      return;
    }
    const body = Object.fromEntries(names.map((name) => [name, fields2[name].value]));
    body.port = Number(body.port);
    if (save && inspected.source) {
      body.python = inspected.python;
      body.sourcePath = inspected.source.pythonPath;
      body.sourceHash = inspected.source.fingerprint;
      if (inspected.source.sharedPaths) body.sharedPaths = inspected.source.sharedPaths;
    } else if (!save && sharedPaths) {
      body.sharedPaths = sharedPaths;
    }
    busy = true;
    operation = save ? { pane: "workspace", title: "\u521D\u59CB\u5316\u5DE5\u4F5C\u533A" } : { pane: "report", title: "\u73AF\u5883\u68C0\u6D4B" };
    desk.open(operation.pane);
    if (!save) inspected = null;
    notify(save ? "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u6216\u521D\u59CB\u5316\u5DE5\u4F5C\u533A\u2026" : "\u6B63\u5728\u7B49\u5F85\u6388\u6743\u6216\u68C0\u6D4B\u670D\u52A1\u5668\u73AF\u5883\u2026");
    refresh();
    try {
      const result = await ctx.request(save ? "/setup/install" : "/setup/inspect", { method: "POST", body });
      if (signal.aborted) return;
      if (save) {
        ctx.onSaved(result.settings);
        fill2(result.settings);
      }
      display(save ? result.inspection : result);
      if (inspected.sourceIssue) notify("\u6E90\u7801\u68C0\u6D4B\u672A\u901A\u8FC7\uFF0C\u8BF7\u67E5\u770B\u8F6F\u94FE\u63A5\u8BE6\u60C5\u3002", true);
      else notify(save ? "\u914D\u7F6E\u5DF2\u4FDD\u5B58\uFF0C\u8BF7\u67E5\u770B\u90E8\u7F72\u68C0\u67E5\u4E0E\u8C03\u4F18\u6761\u4EF6\u3002" : "\u68C0\u6D4B\u5B8C\u6210\uFF0C\u8BF7\u6838\u5BF9\u8DEF\u5F84\u4E0E\u68C0\u67E5\u7ED3\u679C\u3002");
    } catch (error) {
      if (signal.aborted) return;
      inspected = null;
      notify(`${error.message || "\u8BF7\u6C42\u5931\u8D25\u3002"}${save ? " \u8BF7\u91CD\u65B0\u68C0\u6D4B\u540E\u518D\u521D\u59CB\u5316\u3002" : ""}`, true);
    } finally {
      busy = false;
      operation = null;
      if (!signal.aborted) refresh();
    }
    if (ctx.isVisible() && desk.current === (save ? "workspace" : "report")) find(".setup-scroll").scrollTop = 0;
  }
  upgrade.onclick = async () => {
    const { revision } = ctx.settings();
    upgrade.disabled = true;
    probe.dataset.revision = revision;
    probe.textContent = "\u6B63\u5728\u6838\u5BF9\u672C\u673A\u4EFB\u52A1\u548C\u8FDC\u7AEF\u5DE5\u4F5C\u533A\u2026";
    try {
      const result = await ctx.request("/upgrade/status");
      probe.textContent = result.busy ? "\u4EFB\u52A1\u8FD0\u884C\u4E2D\uFF0C\u8BF7\u6682\u7F13\u5347\u7EA7\u63D2\u4EF6\u3002\u5148\u6682\u505C\u5B9E\u9A8C\u6216\u7B49\u5F85\u4EFB\u52A1\u7ED3\u675F\u3002" : `\u622A\u81F3 ${formatDate(probe, /* @__PURE__ */ new Date(), "time")}\uFF0C\u5F53\u524D\u5DE5\u4F5C\u533A\u672A\u68C0\u6D4B\u5230\u8FD0\u884C\u4E2D\u7684\u4EFB\u52A1\u3002\u5347\u7EA7\u524D\u8BF7\u52FF\u542F\u52A8\u65B0\u4EFB\u52A1\u3002`;
    } catch (error) {
      probe.textContent = `\u672A\u80FD\u786E\u8BA4\u662F\u5426\u7A7A\u95F2\uFF0C\u8BF7\u6682\u7F13\u5347\u7EA7\u3002${error.message}`;
    } finally {
      if (ctx.settings().revision !== revision) probe.textContent = "";
      upgrade.disabled = false;
    }
  };
  quickCheck.onclick = inspect.onclick = () => {
    if (!fields2.host.value) desk.open("login");
    else void perform(false);
  };
  for (const button of changes) {
    button.addEventListener("click", () => changeConnection(button.dataset.change), { signal });
  }
  form.addEventListener("input", () => invalidate(inspected ? "\u914D\u7F6E\u5DF2\u4FEE\u6539\uFF0C\u8BF7\u91CD\u65B0\u68C0\u6D4B\u3002" : ""), { signal });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void perform(false);
  }, { signal });
  install.addEventListener("click", () => perform(true), { signal });
  approve.addEventListener("click", () => {
    if (busy || approve.hidden || !inspected?.sourceIssue) return;
    const { pythonPath, target } = inspected.sourceIssue;
    fields2.sourcePath.value = pythonPath;
    sharedPaths = sharedPaths ? `${sharedPaths}
${target}` : target;
    void perform(false);
  }, { signal });
  find("[data-revoke]").addEventListener("click", () => {
    invalidate("\u5DF2\u6E05\u9664\u8349\u7A3F\u4E2D\u7684\u4ED3\u5E93\u5916\u8DEF\u5F84\u6388\u6743\uFF0C\u8BF7\u91CD\u65B0\u68C0\u6D4B\u3002");
  }, { signal });
  find("[data-reset]").addEventListener("click", () => {
    invalidate("\u5DF2\u6062\u590D\u5F53\u524D\u914D\u7F6E\uFF0C\u8BF7\u91CD\u65B0\u68C0\u6D4B\u3002", ctx.settings());
  }, { signal });
  for (const link of panel.querySelectorAll("[data-go]")) {
    link.addEventListener("click", () => {
      if (!busy && !link.disabled) ctx[link.dataset.go]();
    }, { signal });
  }
  function show(target) {
    if (busy || signal.aborted) return;
    const config = ctx.settings();
    if (!config) return;
    void checkPython();
    if (!base || base.revision !== config.revision) {
      const keep = base && dirty();
      if (keep) base = config;
      invalidate(keep ? "\u751F\u6548\u914D\u7F6E\u5DF2\u66F4\u6539\uFF0C\u5DF2\u4FDD\u7559\u8349\u7A3F\u3002\u8BF7\u6838\u5BF9\u76EE\u6807\u670D\u52A1\u5668\u540E\u91CD\u65B0\u68C0\u6D4B\u3002" : "", keep ? null : config);
    } else refresh();
    if (target === "l3") {
      if (!available) {
        desk.open("login");
        if (dirty()) {
          notify("\u6709\u672A\u751F\u6548\u7684\u8349\u7A3F\u3002\u8BF7\u6062\u590D\u751F\u6548\u914D\u7F6E\uFF0C\u6216\u68C0\u6D4B\u5E76\u521D\u59CB\u5316\u8349\u7A3F\u540E\u518D\u6253\u5F00 L3 \u5411\u5BFC\u3002", true);
          find("[data-reset]").focus();
        } else {
          notify("\u5F53\u524D\u68C0\u6D4B\u7ED3\u679C\u4E0E\u5DE5\u4F5C\u533A\u4E0D\u4E00\u81F4\uFF0C\u8BF7\u5148\u91CD\u65B0\u68C0\u6D4B\u670D\u52A1\u5668\u73AF\u5883\u3002", true);
          form.querySelector("[type=submit]").focus();
        }
        return;
      }
      desk.open("l3");
    } else if (target === "agent") {
      desk.open("agent");
      const engine = find("[data-engine]");
      if (!engine.closest("[hidden]")) engine.focus();
    } else if (target === "workspace") {
      const ready = inspected && !install.disabled;
      desk.open(ready ? "workspace" : "login", ready ? install : form.querySelector("[type=submit]"));
    } else if (target === "login") desk.open("login");
    else if (desk.current === "l3" && available) l3.show();
  }
  show.leave = () => {
    ai.leave();
    l3.leave();
  };
  show.connection = () => {
    showConnection();
    if (base && ctx.isVisible()) renderEquipment();
  };
  show.reset = (value2) => {
    desk.close();
    invalidate("", value2);
  };
  return show;
}

// src/lanes.js
var repeat = (count, draw) => Array.from({ length: count }, (_, i) => draw(i)).join("");
var hues = ["var(--tint-0)", "var(--tint-1)", "var(--tint-2)", "var(--tint-3)"];
function fan(index, active2, measured2) {
  const to = 89 + 112 * index;
  const from = 224 + 19 * index;
  const curve2 = (d) => `M228 ${from + d * 0.42} C338 ${from + 4 * d} 335 ${to - 2 * d} 449 ${to + d * 0.86}`;
  const tint = hues[index];
  return `<g stroke="${tint}" opacity="${active2 ? 1 : measured2 ? 0.85 : 0.42}" fill="none">
    <path d="${curve2(0)}" opacity=".055" stroke-width="18"/>
    ${repeat(11, (i) => `<path d="${curve2(i - 5)}" opacity="${i === 5 ? 0.75 : 0.3}" stroke-width="${i === 5 ? 1.2 : 0.75}"/>`)}
    ${active2 || measured2 ? repeat(active2 ? 8 : 3, (i) => `<path class="bit${active2 ? " rapid" : ""}" style="animation-delay:-${i * 0.76}s" d="${curve2(i * 3 % 9 - 4)}" stroke-width="1.8" stroke-linecap="round" stroke="#e8ffff"/>`) : ""}
    <circle cx="449" cy="${to}" r="6" fill="var(--canvas)" stroke-width="1.4"/><circle cx="449" cy="${to}" r="2.5" fill="${tint}"/>
  </g>`;
}
function channel(index, ratio, active2, best) {
  const id = `paa-lane-${index}`, tint = hues[index], length = ratio * 646;
  return `<svg class="channel" aria-hidden="true" viewBox="0 0 646 50" preserveAspectRatio="none" fill="none">
    <defs>
      <linearGradient id="${id}-fog"><stop stop-color="${tint}" stop-opacity=".07"/><stop offset=".82" stop-color="${tint}" stop-opacity=".27"/><stop offset="1" stop-color="${tint}" stop-opacity=".62"/></linearGradient>
      <linearGradient id="${id}-face" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".88"/><stop offset=".09" stop-color="${tint}" stop-opacity=".92"/><stop offset=".5" stop-color="${tint}" stop-opacity=".28"/><stop offset="1" stop-color="${tint}" stop-opacity=".77"/></linearGradient>
      <radialGradient id="${id}-light"><stop stop-color="white"/><stop offset=".14" stop-color="${tint}" stop-opacity=".76"/><stop offset="1" stop-color="${tint}" stop-opacity="0"/></radialGradient>
      <pattern id="${id}-packets" width="17" height="50" patternUnits="userSpaceOnUse">
        <path d="M2 18h12v14H2z" fill="url(#${id}-face)" stroke="${tint}" stroke-width=".7"/>
        <path d="M2 18l3-4h12l-3 4z" fill="${tint}" opacity=".9"/><path d="M14 18l3-4v14l-3 4Z" fill="${tint}" opacity=".46"/>
        <path d="M4 20v9M7 22h5" stroke="#fff" opacity=".32"/>
      </pattern>
    </defs>
    <path d="M0 12H646V37H0Z" stroke="${tint}" stroke-opacity=".25" fill="${tint}" fill-opacity=".045"/>
    <path d="M0 25H646" stroke="${tint}" stroke-opacity=".32" stroke-dasharray="2 5"/>
    ${length ? `<g opacity="${best ? 1 : 0.82}"><rect y="12" width="${length}" height="25" fill="url(#${id}-fog)"/>
      <rect y="0" width="${length}" height="50" fill="url(#${id}-packets)"/>
      <path d="M0 12H${length}M0 37H${length}" stroke="${tint}" stroke-opacity=".8"/>
      <ellipse cx="${length}" cy="24.5" rx="${best ? 47 : 29}" ry="25" fill="url(#${id}-light)"/>
      <path d="M${length} 9v31" stroke="#edffff" stroke-width="2"/>
      <path d="M0 12H${length}M0 37H${length}" class="bit" stroke="white"/>
    </g>` : active2 ? `<g class="sampling">${repeat(7, (i) => `<path d="M0 ${16 + 3 * i}H646" class="bit rapid" stroke="${tint}" style="animation-delay:-${i * 0.2}s"/>`)}<ellipse rx="54" ry="23" cy="25" fill="url(#${id}-light)" class="probe"/></g>` : ""}
  </svg>`;
}
var box = `<path d="M7 18 28 7l21 11v23L28 52 7 41Z M7 18l21 11 21-11M28 29v23"/><path d="M7 29l21 11 21-11M7 36l21 11 21-11M17 13l21 11v22M39 13 18 24v22" opacity=".5"/>`;
var chip = `<rect x="10" y="10" width="36" height="36" rx="6"/><rect x="17" y="17" width="22" height="22" rx="2"/>${repeat(5, (i) => `<path d="M${16 + i * 6} 4v6m0 36v6M4 ${16 + i * 6}h6m36 0h6"/>`)}<path d="M22 23h12m-12 5h7m-7 5h12"/>`;
var requests = repeat(3, (i) => `<g transform="translate(0 ${-11 * i})"><path d="M9 35v8a19 7 0 0 0 38 0v-8"/><ellipse cx="28" cy="35" rx="19" ry="7"/><circle fill="currentColor" cx="39" cy="43" r="1"/></g>`);
var sliders = repeat(3, (i) => `<g transform="translate(${i * 4} ${-i * 5})"><path d="M5 24 41 13v24L5 49z" fill-opacity=".13"/></g>`) + `<path d="M13 29 35 22M13 38 35 31"/><circle cx="26" cy="25" r="3" fill="currentColor"/><circle cx="20" cy="36" r="3" fill="currentColor"/>`;
var glyphs = [box, chip, requests, sliders].map((content) => `<svg class="etched" viewBox="0 0 56 56" aria-hidden="true" stroke-linejoin="round" stroke-linecap="round" fill="currentColor" fill-opacity=".08" stroke="currentColor" stroke-width="1.45">${content}</svg>`);

// src/processor.js
var repeat2 = (count, draw) => Array.from({ length: count }, (_, i) => draw(i)).join("");
var around = (draw) => repeat2(4, (i) => `<g transform="rotate(${90 * i})">${draw(i)}</g>`);
var instance2 = 0;
var plane = "matrix(1 .525 -1 .525 0 0)";
function deck(id, y, radius, depth2, finish, surface) {
  const x = radius * 2 - 4, h = x * 0.525;
  const outline = `M-${x} -2.1 -4 -${h}H4L${x} -2.1v4.2L4 ${h}H-4L-${x} 2.1Z`;
  const lip = `M-${x} 2.1 -4 ${h}H4L${x} 2.1`;
  const skirt = `${lip}v${depth2}L4 ${h + depth2}H-4L-${x} ${2.1 + depth2}Z`;
  return `<g transform="translate(170 ${y})">
    <path d="${skirt}" fill="url(#${id}-wall)" stroke="#3ca3ff" stroke-width=".8"/>
    <path d="${lip}" transform="translate(0 ${depth2 - 1.8})" stroke="#42dbff" stroke-opacity=".6" stroke-width=".65"/>
    ${repeat2(2, (i) => `<g transform="scale(${i ? -1 : 1} 1)">
      <path d="M4 ${h} ${x} 2.1v${depth2}L4 ${h + depth2}Z" fill="${i ? "#53efff" : "#0c155a"}" opacity=".17"/>
      <g transform="matrix(1 -.525 0 1 4 ${h})">
        <rect x="3" y="1.6" width="${x - 10}" height="${depth2 - 3.5}" fill="url(#${id}-pins)" opacity="${finish === "cap" ? ".42" : ".9"}"/>
        <path d="M7 1h19m${x - 51} 0h12" stroke="#f0ffff" stroke-width="1.1"/>
      </g>
      <path d="M4 ${h}v${depth2}M${x} 2.1v${depth2}" stroke="#9cfbff" stroke-width=".8"/>
    </g>`)}
    <path d="M-4 ${h}h8v${depth2}h-8Z" fill="#96faff" opacity=".42"/>
    <path d="${outline}" fill="url(#${id}-${finish})" stroke="#8ceaff" stroke-width="1.2"/>
    <g transform="${plane}">${surface}</g>
    <path d="${lip}" stroke="#23eeff" stroke-width="3" filter="url(#${id}-bloom)" opacity=".76"/>
    <path d="${lip}" stroke="url(#${id}-edge)" stroke-width="1.25"/>
    <path class="ocp-current" d="${lip}" stroke="#fff" stroke-width="1.5" stroke-dasharray="8 58 2 24"/>
    <use href="#${id}-spark" y="${h}"/>
  </g>`;
}
function bridge(id, bottom, span, height) {
  return `<g transform="translate(170 ${bottom})">${repeat2(2, (side) => `
    <g transform="matrix(${side ? -1 : 1} -.525 0 1 0 ${span * 0.525})">
      <rect y="-${height}" width="${span}" height="${height}" fill="url(#${id}-shaft)"/>
      <path d="M0 0H${span}" stroke="#58f6ff" stroke-width=".8" opacity=".6"/>
      <path d="${repeat2(Math.floor(span / 4), (i) => `M${i * 4 + 1} 0v-${height}`)}" stroke="#69dfff" stroke-width=".7" opacity=".5"/>
      ${repeat2(5, (i) => `<path d="M${i * 20 + 6} 0v-${height}" stroke="#a4ffff" stroke-width="1.4" stroke-dasharray="3 20" class="ocp-current" style="animation-delay:-${i * 0.36}s"/>`)}
    </g>`)}
  </g>`;
}
function ground(id) {
  return `<ellipse cx="170" cy="173" rx="167" ry="146" fill="url(#${id}-aura)" opacity=".45"/>
    <g transform="translate(170 247) scale(1 .335)">
      <circle r="146" fill="url(#${id}-aura)"/>
      <g stroke="#349fff">
        <circle r="139" stroke-width=".85" opacity=".32"/>
        <circle r="132" stroke-dasharray="1 5.48" stroke-width="3" opacity=".42"/>
        <circle r="124" opacity=".57"/>
        <circle r="103" opacity=".36"/>
      </g>
      <circle r="124" stroke="#52ddff" stroke-width="2" stroke-dasharray="68 24 6 95 29 168" opacity=".75"/>
      <circle class="ocp-current" r="139" stroke="#94faff" stroke-width="1.8" stroke-dasharray="12 80" opacity=".64"/>
    </g>
    <g transform="translate(170 211)"><g transform="${plane}">${around(() => `<use href="#${id}-fan"/>`)}</g></g>`;
}
function carrier(id) {
  return `<rect x="-63" y="-63" width="126" height="126" rx="3" fill="url(#${id}-grid)" stroke="#45ceff" stroke-width=".7"/>
    ${around(() => `<use href="#${id}-board"/>`)}
    <rect x="-49" y="-49" width="98" height="98" rx="2.5" fill="#092467" fill-opacity=".65" stroke="#75cfff"/>`;
}
function matrix(id) {
  return `<rect x="-57" y="-57" width="114" height="114" rx="2" fill="#061e52" stroke="#55b3ff"/>
    ${repeat2(7, (row) => `<g transform="translate(-55 ${row * 16 - 55})">${repeat2(7, (col) => `<use href="#${id}-core" x="${col * 16}" opacity="${[0.62, 0.96, 0.78, 0.48, 0.85][(row * 3 + col * 2 + row * col) % 5]}"/>`)}</g>`)}
    ${around(() => `<path d="M-52 58h21m4 0h2m52 0h16" stroke="#93faff" stroke-width="1.1"/>`)} `;
}
function crown(id) {
  return `<rect x="-47" y="-47" width="94" height="94" rx="3" fill="url(#${id}-grid)" stroke="#95faff" stroke-width=".7"/>
    <rect x="-43" y="-43" width="86" height="86" rx="4" fill="url(#${id}-glass)" stroke="#22caff" stroke-width="1.6"/>
    ${around(() => `<g stroke="#9ffaff">
      <path d="M-38 -22v-13l3-3h14M-35 -28v-4l3-3h4" stroke-width="1.2"/>
      <path d="M-29 -45H29" stroke-width="2.3" stroke-dasharray=".9 2.3"/>
      <path d="M-14 -38h24m-25 3h2m2 0h2m2 0h13" stroke-width=".65" opacity=".8"/>
      <circle cx="-41" cy="-41" r="1.1" fill="#fff"/>
    </g>`)}
    <path d="M-40 -22v-15l3-3h74l3 3v8L-40 8Z" fill="#bcffff" opacity=".09"/>
    <g clip-path="url(#${id}-window)"><rect class="ocp-scan" x="-64" y="-17" width="128" height="18" fill="url(#${id}-scan)"/></g>
    <g stroke-linejoin="round" stroke-width="5.4">
      <use href="#${id}-letters" y="2.2" stroke="#0048ad"/>
      <use href="#${id}-letters" stroke="#54ffff" filter="url(#${id}-bloom)"/>
      <use href="#${id}-letters" stroke="#fff"/>
    </g>`;
}
function optics(id) {
  return `<radialGradient id="${id}-aura">
      <stop stop-color="#14e7ff" stop-opacity=".86"/><stop offset=".45" stop-color="#098bff" stop-opacity=".46"/><stop offset="1" stop-color="#0651fd" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${id}-shine">
      <stop stop-color="#fff"/><stop offset=".13" stop-color="#90ffff" stop-opacity=".9"/><stop offset=".46" stop-color="#2beaff" stop-opacity=".36"/><stop offset="1" stop-color="#00caff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="${id}-base" x2=".4" y2="1">
      <stop stop-color="#108fd4" stop-opacity=".76"/><stop offset=".5" stop-color="#081d51" stop-opacity=".96"/><stop offset="1" stop-color="#144bb1" stop-opacity=".88"/>
    </linearGradient>
    <linearGradient id="${id}-silicon" x2=".84" y2="1">
      <stop stop-color="#56faff"/><stop offset=".34" stop-color="#06397b"/><stop offset=".77" stop-color="#1262e0"/><stop offset="1" stop-color="#3de3ff"/>
    </linearGradient>
    <linearGradient id="${id}-cap" x2=".48" y2="1">
      <stop stop-color="#b5ffff"/><stop offset=".27" stop-color="#32e2ff"/><stop offset=".61" stop-color="#086bdf"/><stop offset="1" stop-color="#52efff"/>
    </linearGradient>
    <linearGradient id="${id}-glass" x1=".05" y1=".92" x2=".86" y2="0">
      <stop stop-color="#19c6ff"/><stop offset=".26" stop-color="#0570cf"/><stop offset=".6" stop-color="#064cb6"/><stop offset=".89" stop-color="#0880df"/><stop offset="1" stop-color="#22dbff"/>
    </linearGradient>
    <linearGradient id="${id}-wall">
      <stop stop-color="#65faff"/><stop offset=".04" stop-color="#236ef1"/><stop offset=".17" stop-color="#075bcd"/><stop offset=".3" stop-color="#19bcff"/><stop offset=".43" stop-color="#0b54c7"/><stop offset=".5" stop-color="#65faff"/><stop offset=".54" stop-color="#1669db"/><stop offset=".72" stop-color="#09225c"/><stop offset=".94" stop-color="#084a9b"/><stop offset="1" stop-color="#43deff"/>
    </linearGradient>
    <linearGradient id="${id}-edge">
      <stop stop-color="#fff"/><stop offset=".22" stop-color="#61feff"/><stop offset=".5" stop-color="#fff"/><stop offset=".78" stop-color="#50c6ff"/><stop offset="1" stop-color="#bbffff"/>
    </linearGradient>
    <linearGradient id="${id}-shaft">
      <stop stop-color="#48fbff" stop-opacity=".62"/><stop offset=".07" stop-color="#229bff" stop-opacity=".38"/><stop offset=".49" stop-color="#1444b1" stop-opacity=".26"/><stop offset=".76" stop-color="#33dcff" stop-opacity=".45"/><stop offset="1" stop-color="#15b1ff" stop-opacity=".18"/>
    </linearGradient>
    <linearGradient id="${id}-scan" x2="0" y2="1">
      <stop stop-color="#5bffff" stop-opacity="0"/><stop offset=".92" stop-color="#5bffff" stop-opacity=".4"/><stop offset="1" stop-color="#fff"/>
    </linearGradient>
    <filter id="${id}-bloom" x="-40%" y="-60%" width="180%" height="220%"><feGaussianBlur stdDeviation="3.2"/></filter>
    <clipPath id="${id}-window"><rect x="-42" y="-42" width="84" height="84" rx="3"/></clipPath>
    <g id="${id}-spark" class="ocp-glint">
      <circle r="13" fill="url(#${id}-shine)"/><ellipse rx="16" ry="1.3" fill="url(#${id}-shine)"/><circle r="1.55" fill="#fff"/>
    </g>`;
}
function etchings(id) {
  return `<pattern id="${id}-pins" width="20" height="10" patternUnits="userSpaceOnUse">
      <path d="M1 0v10M5 0v10M9 0v10M13 0v10" stroke="#91efff" stroke-width="1.9"/>
      <path d="M2 0v10M6 0v10M10 0v10M14 0v10" stroke="#0455b8" stroke-width=".85"/>
    </pattern>
    <pattern id="${id}-grid" width="6" height="6" patternUnits="userSpaceOnUse">
      <path d="M0 6V0H6" stroke="#a0f9ff" stroke-width=".8" opacity=".52"/><circle cx=".7" cy=".7" r=".6" fill="#94faff"/>
    </pattern>
    <g id="${id}-core">
      <rect width="14" height="14" rx="1.2" stroke="#6aeaff" stroke-width=".7" fill="#1050b1"/>
      <path d="M2 3h10M2 6.5h10M2 10h10" stroke="#4adeff" stroke-dasharray="2.7 .95" stroke-width="2.3"/>
      <path d="M2 12.5h4m1 0h1" stroke="#e2ffff"/>
    </g>
    <g id="${id}-board">
      ${repeat2(19, (i) => {
    const x = (i - 9) * 6, s = Math.sign(x) * 3, end = 60 - i % 3;
    return `<path d="M${x - s} 36v${13 - i % 3}l${s} 3V${end}" stroke="${i % 3 ? "#369fff" : "#99ffff"}" stroke-width=".92"/><circle cx="${x}" cy="${end}" r="1.37" fill="#94edff"/>`;
  })}
      <circle cx="-58" cy="58" r="2.8" stroke="#b0faff" stroke-width=".9"/><circle cx="-58" cy="58" r="1.35" fill="#ebffff"/>
    </g>
    <g id="${id}-fan">
      ${repeat2(15, (i) => {
    const x = (i - 7) * 7, bend = Math.sign(x) * (4 + Math.abs(i - 7)), end = [79, 86, 82, 89, 84][i % 5];
    const trace = `M${x} 55V${66 + i % 3}l${bend} ${Math.abs(bend)}V${end}`;
    return `<path d="${trace}" stroke="#2fa3ff" stroke-width=".9" opacity=".56"/>
          ${i % 3 === 1 ? `<path class="ocp-current" d="${trace}" stroke="#6effff" stroke-width="1.3" stroke-dasharray="4 19"/>` : ""}
          <circle cx="${x + bend}" cy="${end}" r="${i % 3 ? 1.12 : 1.7}" fill="${i % 3 ? "#499dff" : "#87fbff"}"/>`;
  })}
    </g>
    <path id="${id}-letters" d="M-17 -6v-2q0-5-5-5h-7q-5 0-5 5V8q0 5 5 5h7q5 0 5-5V2h-9 M-8 15V-13H3q6 0 6 6v3q0 6-6 6H-8 M17 -15V6q0 7 7 7h3q7 0 7-7V-15"/>`;
}
function atmosphere(id) {
  return repeat2(2, (side) => `<g transform="translate(170 0) scale(${side ? -1 : 1} 1)">
    ${repeat2(19, (i) => {
    const x = (i * 39 + 17 * side) % 141, y = 34 + x * 0.52 + (i * 17 + 13 * side) % 63;
    return `<g class="ocp-mote" style="animation-delay:-${i * 0.37 + side}s" opacity="${i % 3 ? ".8" : ".54"}">
        ${i % 4 === 1 ? `<path d="M${x} ${y}v${18 + i}" stroke="#53eeff" stroke-width=".65" opacity=".35"/><circle cx="${x}" cy="${y}" r="6" fill="url(#${id}-shine)"/>` : ""}
        <circle cx="${x}" cy="${y}" r="${i % 4 === 1 ? 1.16 : 0.74}" fill="#9afaff"/>
      </g>`;
  })}
  </g>`);
}
function processor(live2) {
  const id = `ocp${++instance2}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" width="100%" height="100%" viewBox="0 0 340 340" class="ocp-gpu${live2 ? " ocp-live" : ""}" fill="none" stroke-linejoin="round">
    <style>
      .ocp-gpu .ocp-scan {opacity:0}
      @media (prefers-reduced-motion:no-preference) {
        .ocp-gpu .ocp-glint {animation:ocp-breathe 4.8s ease-in-out infinite alternate}
        .ocp-live .ocp-glint {animation-duration:1.4s}
        .ocp-live .ocp-scan {opacity:.78;animation:ocp-sweep 3.2s linear infinite}
        .ocp-live .ocp-current {animation:ocp-travel 3.6s linear infinite}
        .ocp-live .ocp-mote {animation:ocp-rise 4.8s ease-out infinite}
      }
      @keyframes ocp-breathe {from {opacity:.58} to {opacity:1}}
      @keyframes ocp-sweep {from {transform:translateY(-45px)} 75%,to {transform:translateY(62px)}}
      @keyframes ocp-travel {to {stroke-dashoffset:-92}}
      @keyframes ocp-rise {0% {transform:translateY(14px);opacity:0} 38% {opacity:1} 100% {transform:translateY(-18px);opacity:0}}
    </style>
    <defs>${optics(id)}${etchings(id)}</defs>
    ${ground(id)}${atmosphere(id)}
    ${deck(id, 196, 66, 10, "base", carrier(id))}
    ${bridge(id, 196, 98, 39)}
    ${deck(id, 150, 60, 8, "silicon", matrix(id))}
    ${bridge(id, 150, 86, 32)}
    ${deck(id, 106, 50, 13, "cap", crown(id))}
    <use href="#${id}-spark" x="74" y="106"/><use href="#${id}-spark" x="266" y="108"/>
    <use href="#${id}-spark" x="286" y="152"/><use href="#${id}-spark" x="42" y="198"/>
  </svg>`;
}

// src/tune-board.js
var state = { queued: "\u6392\u961F\u4E2D", running: "\u6267\u884C\u4E2D", succeeded: "\u5DF2\u5B8C\u6210", failed: "\u5931\u8D25", cancelled: "\u5DF2\u53D6\u6D88" };
var live = (job) => job?.status === "queued" || job?.status === "running";
var flags = (trial) => trial.flags.join(" ") || "SGLang \u9ED8\u8BA4\u53C2\u6570";
var measured = (trial) => Number.isFinite(trial.throughput) && trial.throughput > 0;
var measuring = (job, trial) => job?.status === "running" && trial.throughput === null && !trial.error;
var rate = (trial) => `${trial.throughput.toFixed(2)} tokens/s`;
var baseline = { label: "\u9ED8\u8BA4\u57FA\u51C6", flags: [] };
var plans = {
  L1: [
    baseline,
    { label: "\u9759\u6001\u663E\u5B58 75%", flags: ["--mem-fraction-static", "0.75"] },
    { label: "\u9759\u6001\u663E\u5B58 85%", flags: ["--mem-fraction-static", "0.85"] },
    { label: "\u9650\u5236\u5E76\u53D1 8", flags: ["--max-running-requests", "8"] }
  ],
  L2: [
    baseline,
    { label: "\u5173\u95ED CUDA Graph", flags: ["--disable-cuda-graph"] },
    { label: "Triton \u6CE8\u610F\u529B", flags: ["--attention-backend", "triton"] },
    { label: "FlashInfer \u6CE8\u610F\u529B", flags: ["--attention-backend", "flashinfer"] }
  ]
};
function groups(job, level) {
  if (!job) return plans[level];
  return plans[job.level].map((candidate, i) => job.trials[i] ?? candidate);
}
function delta(trial, base) {
  const gain = 100 * (trial.throughput / base.throughput - 1);
  return `${gain > 0 ? "+" : ""}${gain.toFixed(2)}%`;
}
var precision = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
var ticks = { maximumSignificantDigits: 5 };
var modelName = (path) => path.split("/").at(-1);
var fields = [["model", "\u672C\u5730\u6A21\u578B"], ["gpu", "\u8FD0\u884C\u73AF\u5883"], ["datasetId", "\u8BC4\u6D4B\u6570\u636E"], ["level", "\u8C03\u4F18\u7B56\u7565"]];
function showHardware(model, gpu, job, draft) {
  const path = job?.model || draft.model;
  const card = job ? `GPU ${job.gpu}` : draft.gpu;
  const label2 = path || draft.missing || "\u6682\u65E0\u6A21\u578B";
  model.translate = !path;
  model.textContent = modelName(label2);
  model.title = label2;
  gpu.translate = !card;
  gpu.textContent = gpu.title = card || draft.missing || "\u65E0\u7A7A\u95F2\u663E\u5361";
}
function mountDock(dock, { configure, detail, toggle, readOnly }) {
  const strip = el(dock, "section", null, "tune-settings glass");
  const tabs2 = el(strip, "div", null, "tune-tabs");
  const current = action(tabs2, "\u4EFB\u52A1\u914D\u7F6E", () => toggle(false), "tune-tab");
  const next = action(tabs2, "\u4E0B\u6B21\u914D\u7F6E", () => toggle(true), "tune-tab");
  const title = el(tabs2, "strong", readOnly ? "\u4EFB\u52A1\u914D\u7F6E" : "\u4E0B\u6B21\u914D\u7F6E");
  const items = fields.map(([name], i) => {
    const button = el(strip, "button", null, "tune-setting");
    button.type = "button";
    button.dataset.setting = name;
    button.innerHTML = glyphs[i];
    const copy = el(button, "span");
    const label2 = el(copy, "small");
    const value = el(copy, "strong");
    button.insertAdjacentHTML("beforeend", icon("right", 15));
    return { button, label: label2, value, edit: () => configure(name) };
  });
  return (job, editing, draft) => {
    strip.hidden = readOnly && !job;
    current.hidden = next.hidden = readOnly || !job;
    title.hidden = !readOnly && !!job;
    const actual = editing ? null : job;
    current.setAttribute("aria-pressed", String(!!actual));
    next.setAttribute("aria-pressed", String(!actual));
    showHardware(items[0].value, items[1].value, actual, draft);
    const { datasetName, samples, level } = actual || draft;
    const data = items[2].value;
    if (datasetName) {
      const name = raw(datasetName);
      name.title = datasetName;
      data.removeAttribute("title");
      data.replaceChildren(name, " \xB7 ", samples ? `\u524D ${samples} \u6761` : "\u6838\u5BF9\u6837\u672C\u6570");
    } else data.textContent = data.title = "\u6A21\u62DF\u8BF7\u6C42 \xB7 256 \u2192 64";
    const strategy = items[3].value;
    strategy.textContent = strategy.title = level === "L1" ? "L1 \xB7 \u663E\u5B58\u4E0E\u5E76\u53D1" : "L2 \xB7 \u56FE\u4E0E\u6CE8\u610F\u529B";
    items.forEach(({ button, label: label2, edit }, i) => {
      button.onclick = actual ? detail : edit;
      label2.textContent = actual && i === 1 ? "\u4EFB\u52A1\u663E\u5361" : fields[i][1];
    });
  };
}
function mountLane(chart, i, inspect) {
  const row = action(chart, "", () => inspect(i), "tune-lane");
  row.dataset.trial = i;
  row.style.setProperty("--tint", hues[i]);
  const name = el(row, "span", null, "tune-lane-name");
  el(name, "small", i ? `\u5019\u9009 0${i}` : "\u57FA\u51C6");
  const label2 = el(name, "b");
  const badge = el(name, "em", i ? "\u63A8\u8350" : "\u4FDD\u7559\u9ED8\u8BA4");
  const track = el(row, "span", null, "tune-track");
  const result = el(row, "span", null, "tune-lane-rate");
  return (job, trial, base, max) => {
    const testing = measuring(job, trial), done = measured(trial);
    const winner = done && job?.best?.label === trial.label;
    row.classList.toggle("testing", testing);
    row.classList.toggle("winner", winner);
    label2.textContent = trial.label;
    badge.hidden = !winner;
    track.dataset.map = done || testing ? hues[i] : "var(--control)";
    track.innerHTML = channel(i, done ? trial.throughput / max : 0, testing, winner);
    if (measured(base)) el(track, "i").style.left = `${base.throughput / max * 100}%`;
    result.replaceChildren();
    if (done) {
      el(result, "strong", formatNumber(result, trial.throughput, precision));
      el(result, "small", "tokens/s");
      if (!i) el(result, "em", "\u9ED8\u8BA4\u57FA\u51C6");
      else if (measured(base)) el(result, "em", delta(trial, base), trial.throughput < base.throughput ? "tune-error" : "tune-ok");
    } else {
      const status = trial.error ? "\u5931\u8D25" : testing ? "\u6D4B\u91CF\u4E2D" : !job || live(job) ? "\u5F85\u6D4B" : "\u672A\u6D4B";
      el(result, "b", status, trial.error ? "tune-error" : "");
    }
    result.insertAdjacentHTML("beforeend", icon("right", 16));
  };
}
var visibleJob = (selected, editing) => editing && !live(selected) ? null : selected;
function mountBench({ scene, dock }, handlers) {
  const updateDock = mountDock(dock, handlers);
  const bench = el(scene, "section", null, "tune-bench");
  bench.setAttribute("aria-label", "\u5355\u5361\u541E\u5410\u91CF\u5BF9\u6BD4");
  bench.innerHTML = '<svg class="tune-fan" viewBox="0 0 1340 540" aria-hidden="true"></svg>';
  const wires = bench.firstElementChild;
  const device2 = action(bench, "", handlers.readOnly ? handlers.detail : () => handlers.configure("gpu"), "tune-device");
  device2.dataset.config = "";
  device2.dataset.map = "#5483c9";
  device2.setAttribute("aria-label", handlers.readOnly ? "\u67E5\u770B\u8C03\u4F18\u4EFB\u52A1" : "\u914D\u7F6E\u4E0B\u6B21\u8C03\u4F18");
  const chip2 = el(device2, "span", null, "tune-chip");
  chip2.innerHTML = processor(false);
  const caption2 = el(device2, "span", null, "tune-caption");
  const gpu = el(caption2, "strong"), model = el(caption2, "small");
  const chart = el(bench, "div", null, "tune-lanes");
  const lanes = hues.map((_, i) => mountLane(chart, i, handlers.inspect));
  const ruler = el(chart, "div", null, "tune-ruler");
  ruler.setAttribute("aria-hidden", "true");
  ruler.translate = false;
  const outcome = el(bench, "div", null, "tune-outcome");
  const text2 = el(outcome, "span");
  const command = el(outcome, "code");
  const progress = el(outcome, "progress");
  progress.setAttribute("aria-label", "\u5DF2\u6D4B\u7EC4\u6570");
  const stop = action(outcome, "\u53D6\u6D88\u8C03\u4F18", handlers.cancel, "link", "stop");
  const details = action(outcome, "\u4EFB\u52A1\u8BE6\u60C5", handlers.detail, "link", "arrow");
  const back = action(outcome, "\u8FD4\u56DE\u4EFB\u52A1", () => handlers.toggle(false), "link", "history");
  let previousJob, previousLevel;
  return (selected, editing, draft) => {
    updateDock(selected, editing, draft);
    const job = visibleJob(selected, editing);
    const active2 = live(job);
    showHardware(model, gpu, job, draft);
    stop.hidden = handlers.readOnly || !active2;
    details.hidden = !job || active2 && !handlers.readOnly;
    back.hidden = !selected || !!job;
    progress.hidden = !active2;
    command.hidden = !job?.best;
    if (job?.best) {
      text2.title = text2.textContent = job.best.flags.length ? "\u63A8\u8350\u53C2\u6570" : "\u5EFA\u8BAE\u4FDD\u7559\u9ED8\u8BA4\u53C2\u6570";
      command.translate = !job.best.flags.length;
      command.textContent = flags(job.best);
    } else if (active2) {
      const count = job.trials.filter((t) => measured(t) || t.error).length;
      progress.max = 4;
      progress.value = count;
      text2.title = text2.textContent = `${state[job.status]} \xB7 \u5DF2\u6D4B ${count} / 4 \u7EC4`;
    } else {
      text2.title = text2.textContent = job ? job.reason || state[job.status] : draft.issue || "\u4F9D\u6B21\u6D4B\u91CF\u9ED8\u8BA4\u57FA\u51C6\u548C\u4E09\u7EC4\u5019\u9009\uFF0C\u4EC5\u6BD4\u8F83\u541E\u5410\u91CF\u3002";
    }
    if (job === previousJob && draft.level === previousLevel) return;
    previousJob = job;
    previousLevel = draft.level;
    const plan = groups(job, draft.level);
    const peak = Math.max(...plan.map((t) => measured(t) ? t.throughput : 0));
    const step = peak >= 200 ? 200 : peak ? 4 * 10 ** Math.floor(Math.log10(peak / 4)) : 1;
    const max = Math.ceil(peak / step) * step || 1;
    chip2.firstElementChild.classList.toggle("ocp-live", active2);
    wires.innerHTML = plan.map((t, i) => fan(i, measuring(job, t), measured(t))).join("");
    lanes.forEach((draw, i) => draw(job, plan[i], plan[0], max));
    ruler.replaceChildren();
    if (peak) for (let i = 0; i <= 4; i++) el(ruler, "span", formatNumber(ruler, max * i / 4, ticks));
    const symbol = outcome.querySelector(":scope > svg");
    symbol?.remove();
    outcome.insertAdjacentHTML("afterbegin", icon(active2 ? "pulse" : job?.best ? "code" : "target", 18));
  };
}

// src/tune-view.js
var setupPrompt = "\u8BF7\u5728\u670D\u52A1\u5668\u73AF\u5883\u4E2D\u68C0\u6D4B\u5E76\u521D\u59CB\u5316 SGLang \u8FD0\u884C\u5668\u3002";
var requestInfo = (job) => job.datasetId ? [raw(job.datasetName), " \xB7 ", `\u524D ${job.samples} \u6761`] : ["\u6A21\u62DF\u8BF7\u6C42 \xB7 \u8F93\u5165 256\u3001\u8F93\u51FA 64 tokens"];
function showFlags(parent, trial) {
  el(parent, "code", flags(trial)).translate = !trial.flags.length;
}
function report(job, cancel, compare) {
  const card = document.createElement("article");
  card.className = "tune-box tune-job";
  const head = el(card, "div", null, "tune-line");
  el(head, "h3", `${job.level} \xB7 GPU ${job.gpu}`);
  el(head, "span", state[job.status], "tune-status").dataset.status = job.status;
  if (cancel && live(job)) action(head, "\u53D6\u6D88\u8C03\u4F18", () => cancel(job.id), "btn danger");
  action(head, "\u67E5\u770B\u5BF9\u6BD4", () => compare(job.id)).dataset.compare = "";
  el(card, "code", job.id.slice(0, 12));
  el(card, "p", job.model, "tune-model").translate = false;
  const workload = el(card, "p", null, "muted");
  workload.append(...requestInfo(job));
  if (job.datasetId) {
    workload.append(" \xB7 ", "\u4EC5\u6D4B\u541E\u5410");
    el(card, "code", `SHA-256 \xB7 ${job.datasetId}`);
  }
  if (job.sourcePath) el(card, "code").append("SGLang \u6E90\u7801", " \xB7 ", raw(job.sourcePath));
  if (job.best) {
    const { label: label2, gainPct, flags: flags2 } = job.best;
    const result = el(card, "div", flags2.length ? `${label2} \xB7 \u8F83\u9ED8\u8BA4\u57FA\u51C6` : "\u672A\u8D85\u8FC7\u9ED8\u8BA4\u57FA\u51C6\uFF0C\u4FDD\u7559\u9ED8\u8BA4\u53C2\u6570", "tune-result");
    if (flags2.length) el(result, "strong", `+${gainPct.toFixed(2)}%`);
  }
  const peak = job.trials.reduce((max, trial) => measured(trial) ? Math.max(max, trial.throughput) : max, 0);
  for (const trial of job.trials) {
    const row = el(card, "div", null, "tune-trial");
    if (job.best?.label === trial.label) row.classList.add("tune-best");
    el(row, "strong", trial.label);
    showFlags(row, trial);
    if (measured(trial)) {
      const meter = el(row, "progress");
      meter.setAttribute("aria-label", `${trial.label}\u541E\u5410\u91CF`);
      meter.max = peak;
      meter.value = trial.throughput;
      meter.setAttribute("aria-valuetext", rate(trial));
      el(row, "span", rate(trial), "tune-rate");
    } else {
      el(row, "span", trial.error || (measuring(job, trial) ? "\u6D4B\u91CF\u4E2D" : "\u65E0\u7ED3\u679C"), trial.error ? "tune-error" : "muted");
    }
  }
  if (job.reason) el(card, "p", job.reason, job.status === "failed" ? "tune-error" : "muted");
  return card;
}
function unchanged(job, previous) {
  if (job.id !== previous.id || job.status !== previous.status || job.reason !== previous.reason || job.trials.length !== previous.trials.length) return false;
  const last = job.trials.at(-1), before = previous.trials.at(-1);
  return last?.throughput === before?.throughput && last?.error === before?.error;
}
function fill(select, options) {
  const old = select.value;
  select.replaceChildren(...options.map(([name, value]) => new Option(name, value)));
  if (options.some(([, value]) => String(value) === old)) select.value = old;
  select.disabled = !options.length;
}
function mountTune(panel, { signal, request, settings, openSetup, openDatasets, isVisible }) {
  panel.replaceChildren();
  const canvas = mountCanvas(panel, { signal, isVisible }, "\u81EA\u52A8\u8C03\u4F18");
  const { drawer, ops, dock } = canvas;
  drawer.innerHTML = `
    <div class="tune-feedback" role="status" hidden></div>
    <div class="tune-feedback tune-upgrade" role="status" hidden></div>
    <section class="tune-pane" data-form hidden>
      <div class="tune-line"><button class="link" data-open>\u68C0\u67E5\u670D\u52A1\u5668\u73AF\u5883</button><button class="link" data-reload>\u5237\u65B0\u8D44\u6E90</button></div>
      <p data-target class="muted"></p>
      <p data-summary aria-live="polite"></p>
      <label>\u672C\u5730\u6A21\u578B<select name="model" translate="no"></select></label>
      <label>\u7A7A\u95F2\u663E\u5361<select name="gpu" translate="no"></select></label>
      <div class="tune-data">
        <label for="tune-dataset">\u8BC4\u6D4B\u6570\u636E</label>
        <button type="button" class="link" data-datasets>\u7BA1\u7406\u8BC4\u6D4B\u6570\u636E</button>
        <select id="tune-dataset" name="datasetId" aria-describedby="tune-workload"><option value="">\u6A21\u62DF\u8BF7\u6C42\uFF08\u9ED8\u8BA4\uFF09</option></select>
      </div>
      <label data-samples hidden>\u4F7F\u7528\u524D\u51E0\u6761<input name="samples" type="number" min="1" step="1" required aria-describedby="tune-workload"></label>
      <label>\u7B56\u7565<select name="level"><option value="L1">L1 \xB7 \u663E\u5B58\u4E0E\u5E76\u53D1\u53C2\u6570</option><option value="L2">L2 \xB7 CUDA Graph \u4E0E\u6CE8\u610F\u529B\u540E\u7AEF</option></select></label>
      <details class="tune-box"><summary>\u9ED8\u8BA4\u57FA\u51C6\u4E0E 3 \u7EC4\u5019\u9009\u53C2\u6570</summary><div data-plan></div></details>
      <aside class="tune-box tune-plan">
        <h3>\u6D4B\u91CF\u65B9\u6848</h3>
        <dl>
          <div><dt>\u6BCF\u6279\u8BF7\u6C42</dt><dd>\u6700\u591A 4 \u6761</dd></div>
          <div><dt>\u9884\u70ED\u540E\u6D4B\u91CF</dt><dd>3 \u6B21</dd></div>
          <div><dt>\u5355\u7EC4\u65F6\u9650</dt><dd>15 \u5206\u949F</dd></div>
        </dl>
        <p id="tune-workload" aria-live="polite"></p>
      </aside>
      <p data-source hidden></p>
      <p class="muted">\u53EA\u52A0\u8F7D\u672C\u5730 safetensors\uFF0C\u4E0D\u6267\u884C\u6A21\u578B\u81EA\u5B9A\u4E49\u4EE3\u7801\uFF0C\u4E0D\u66F4\u6539\u5728\u7EBF\u670D\u52A1\u3002\u4EC5\u6BD4\u8F83\u541E\u5410\u91CF\uFF0C\u4E0A\u7EBF\u524D\u8BF7\u53E6\u884C\u9A8C\u8BC1\u8F93\u51FA\u8D28\u91CF\u3002</p>
      <button class="btn primary" data-start disabled>${icon("play")}\u5F00\u59CB\u79BB\u7EBF\u8C03\u4F18</button>
    </section>
    <section class="tune-pane" data-records hidden>
      <div class="tune-line"><span data-title></span><button class="btn" data-refresh>\u5237\u65B0\u4EFB\u52A1</button></div>
      <div data-history></div>
      <button type="button" class="btn" data-load-more hidden>\u52A0\u8F7D\u66F4\u591A\u4EFB\u52A1</button>
    </section>
    <section class="tune-pane" data-inspect hidden>
      <div class="tune-box" data-score></div>
      <p data-context></p>
      <button class="btn" data-more></button>
      <p class="muted">\u53EA\u6BD4\u8F83\u541E\u5410\u91CF\uFF0C\u4E0D\u66F4\u6539\u5728\u7EBF\u670D\u52A1\u3002\u4E0A\u7EBF\u524D\u8BF7\u53E6\u884C\u9A8C\u8BC1\u8D28\u91CF\u3002</p>
    </section>`;
  const get = (selector) => drawer.querySelector(selector);
  const config = settings(), available = Boolean(config.managed);
  const readOnly = Boolean(config.upgradeRequired);
  const pages = historyPages(request, "jobs", "id", live);
  const form = get("[data-form]"), records = get("[data-records]"), inspection = get("[data-inspect]");
  const model = get("[name=model]"), gpu = get("[name=gpu]"), level = get("[name=level]");
  const dataset = get("[name=datasetId]"), samples = get("[name=samples]"), start = get("[data-start]");
  const history = get("[data-history]"), summary = get("[data-summary]"), refresh = get("[data-refresh]");
  const loadMore = get("[data-load-more]");
  const feedback = get(".tune-feedback");
  const message = el(dock, "div", null, "tune-feedback");
  message.dataset.message = "";
  message.setAttribute("role", "status");
  const warning = el(dock, "div", null, "tune-feedback tune-upgrade");
  warning.dataset.upgrade = "";
  warning.setAttribute("role", "status");
  const drawerWarning = get(".tune-upgrade");
  const reload = readOnly ? action(ops, "\u67E5\u770B\u670D\u52A1\u5668\u73AF\u5883", openSetup, "btn", "adjust") : action(ops, "\u5237\u65B0\u8D44\u6E90\u4E0E\u4EFB\u52A1", show, "btn", "refresh");
  const recent = action(ops, "\u6700\u8FD1\u4EFB\u52A1", () => openHistory(), "btn", "history");
  recent.dataset.openHistory = "";
  reload.hidden = recent.hidden = !available;
  const primary = action(ops, "", null, "btn primary");
  primary.hidden = readOnly;
  const bench = mountBench(canvas, {
    configure,
    inspect,
    toggle,
    readOnly,
    detail: () => openHistory(selected()?.id),
    cancel: () => cancel(selected().id)
  });
  get("[data-open]").onclick = openSetup;
  get("[data-datasets]").onclick = openDatasets;
  const target = get("[data-target]");
  target.translate = !available;
  target.textContent = available ? `SSH \xB7 ${config.host} \xB7 ${config.workspace}` : setupPrompt;
  let timer, epoch = 0, info, working2 = false, receipt;
  let primaryLabel, resourceProblem;
  let tasks2 = [], hasMore = false, selectedId, editing = false, inspecting, detailId;
  const clear = () => clearTimeout(timer);
  signal.addEventListener("abort", clear, { once: true });
  const current = (token) => token === epoch && !signal.aborted && isVisible();
  const selected = () => tasks2.find((job) => job.id === selectedId) || tasks2[0];
  const displayed = () => visibleJob(selected(), editing);
  const item = () => info?.datasets?.find((row) => row.id === dataset.value);
  function notice(text2 = "", error = false) {
    receipt = void 0;
    for (const node of [message, feedback]) {
      node.dataset.error = String(error);
      node.textContent = text2;
      node.hidden = !text2;
    }
  }
  function paint() {
    const job = displayed(), data = item(), loading = summary.dataset.state === "loading";
    const busy = receipt?.active || tasks2.some(live);
    const caution = (busy ? "\u4EFB\u52A1\u8FD0\u884C\u4E2D\uFF0C\u8BF7\u6682\u7F13\u5347\u7EA7\u63D2\u4EF6\u3002" : "") + (readOnly ? "\u5F53\u524D\u5DE5\u4F5C\u533A\u4ECD\u4F7F\u7528\u65E7\u7248\u8FD0\u884C\u5668\uFF0C\u8C03\u4F18\u4EFB\u52A1\u53EA\u8BFB\u3002\u8BF7\u5728\u300C\u670D\u52A1\u5668\u73AF\u5883\u300D\u5347\u7EA7\u5DE5\u4F5C\u533A\u540E\u518D\u64CD\u4F5C\u3002" : "");
    for (const node of [warning, drawerWarning]) {
      node.hidden = !caution;
      node.textContent = caution;
    }
    if (samples.validity.customError) validity(samples, "");
    const sampleIssue = data && !samples.validity.valid ? `\u8BF7\u8F93\u5165 1 \u81F3 ${samples.max} \u4E4B\u95F4\u7684\u6574\u6570\u3002` : "";
    if (sampleIssue) validity(samples, sampleIssue);
    const problem = readOnly ? "\u65E7\u7248\u5DE5\u4F5C\u533A\u53EA\u8BFB" : !available ? setupPrompt : start.disabled ? resourceProblem : sampleIssue;
    const card = info?.gpus.find((row) => String(row.index) === gpu.value);
    const missing = readOnly ? "\u53EA\u8BFB" : !available ? "\u5F85\u68C0\u6D4B" : loading ? "\u68C0\u6D4B\u4E2D\u2026" : summary.dataset.state === "error" ? "\u68C0\u6D4B\u5931\u8D25" : "";
    bench(selected(), editing, {
      model: model.value,
      level: level.value,
      missing,
      issue: problem,
      gpu: card && `GPU ${gpu.value} \xB7 ${card.name}`,
      datasetName: data?.name,
      samples: sampleIssue ? null : samples.value
    });
    const edit = job && !editing;
    const label2 = edit ? "\u7F16\u8F91\u4E0B\u6B21\u914D\u7F6E" : loading ? "\u68C0\u6D4B\u4E2D\u2026" : start.disabled ? "\u68C0\u67E5\u670D\u52A1\u5668\u73AF\u5883" : problem ? "\u6838\u5BF9\u6837\u672C\u6570" : "\u5F00\u59CB\u79BB\u7EBF\u8C03\u4F18";
    if (primaryLabel !== label2) {
      primaryLabel = label2;
      primary.innerHTML = icon(edit || problem ? "adjust" : "play");
      primary.append(label2);
    }
    primary.disabled = !edit && loading;
    primary.onclick = edit ? () => configure("model") : start.disabled ? openSetup : problem ? () => configure("samples") : submit;
    const badge = job ? state[job.status] : readOnly ? "\u53EA\u8BFB" : loading ? "\u68C0\u6D4B\u4E2D" : problem ? "\u5F85\u68C0\u67E5" : "\u5F85\u8C03\u4F18";
    const tone = live(job) ? "live" : job?.status === "failed" || !job && problem && !loading ? "warn" : job?.best ? "ready" : "idle";
    const caption2 = job ? `\u5F53\u524D\u4EFB\u52A1 ${job.id.slice(0, 8)} \xB7 ${job.level} \xB7 ${job.datasetId ? `${job.datasetName} \xB7 \u524D ${job.samples} \u6761` : "\u6A21\u62DF\u8BF7\u6C42"} \xB7 \u5355\u5361\u541E\u5410\u91CF\u5BF9\u6BD4` : problem || `${level.value} \xB7 \u4E0B\u6B21\u914D\u7F6E\u9884\u89C8 \xB7 \u5C1A\u672A\u6D4B\u91CF`;
    canvas.update(badge, tone, caption2);
  }
  function open(section, title, subtitle) {
    for (const tab of [form, records, inspection]) tab.hidden = section !== tab;
    canvas.open(title, subtitle);
  }
  function toggle(next) {
    if (next && readOnly) return;
    editing = next;
    canvas.close();
    paint();
  }
  function configure(name) {
    if (!available || readOnly) return openSetup();
    editing = true;
    paint();
    open(form, "\u4E0B\u6B21\u914D\u7F6E", "\u5355\u5361\u79BB\u7EBF\u57FA\u51C6 \xB7 \u4EC5\u6D4B\u541E\u5410");
    form.querySelector(`[name=${name}]`).focus();
  }
  function compare(id) {
    selectedId = id;
    toggle(false);
  }
  function showCards() {
    for (const card of history.children) card.hidden = !!detailId && card.dataset.job !== detailId;
    loadMore.hidden = Boolean(detailId) || !hasMore;
    get("[data-title]").textContent = tasks2.some(live) ? "\u6BCF 5 \u79D2\u5237\u65B0" : "\u541E\u5410\u91CF\u5BF9\u6BD4";
  }
  function openHistory(id) {
    detailId = id;
    showCards();
    open(records, id ? "\u8C03\u4F18\u8BE6\u60C5" : "\u6700\u8FD1\u8C03\u4F18\u4EFB\u52A1", id ? "\u5355\u5361\u79BB\u7EBF\u57FA\u51C6" : "\u5355\u5361\u79BB\u7EBF\u57FA\u51C6 \xB7 \u6BCF\u6B21\u52A0\u8F7D 20 \u6761");
  }
  function score() {
    const { index, id, strategy: strategy2 } = inspecting;
    const job = tasks2.find((row) => row.id === id);
    const box2 = get("[data-score]"), more = get("[data-more]");
    box2.replaceChildren();
    if (id && !job) {
      el(box2, "p", "\u8BE5\u4EFB\u52A1\u5DF2\u4E0D\u5728\u6700\u8FD1\u4EFB\u52A1\u4E2D\u3002", "muted");
      get("[data-context]").textContent = "";
      more.textContent = "\u6700\u8FD1\u4EFB\u52A1";
      more.onclick = () => openHistory();
      return;
    }
    const plan = groups(job, strategy2), trial = plan[index];
    showFlags(box2, trial);
    if (measured(trial)) {
      el(box2, "strong", rate(trial), "tune-score");
      if (index && measured(plan[0])) {
        const gain = delta(trial, plan[0]);
        el(box2, "p", `\u76F8\u5BF9\u9ED8\u8BA4\u57FA\u51C6 ${rate(plan[0])}\uFF1A${gain}`, trial.throughput < plan[0].throughput ? "tune-error" : "tune-ok");
      }
      if (job.best?.label === trial.label) el(box2, "p", index ? "\u8BE5\u7EC4\u541E\u5410\u91CF\u6700\u9AD8\uFF0C\u5EFA\u8BAE\u4F7F\u7528\u4EE5\u4E0A\u542F\u52A8\u53C2\u6570\u3002" : "\u5019\u9009\u6CA1\u6709\u8D85\u8FC7\u9ED8\u8BA4\u57FA\u51C6\uFF0C\u5EFA\u8BAE\u4FDD\u7559\u9ED8\u8BA4\u53C2\u6570\u3002", "tune-result");
    } else if (trial.error) el(box2, "p", trial.error, "tune-error");
    else el(box2, "p", measuring(job, trial) ? "\u6B63\u5728\u6D4B\u91CF\u672C\u7EC4\u541E\u5410\u91CF\u3002" : job && !live(job) ? "\u672C\u7EC4\u6CA1\u6709\u6D4B\u91CF\u7ED3\u679C\u3002" : "\u5C1A\u672A\u6D4B\u91CF\u3002", "muted");
    const context = get("[data-context]");
    if (job) context.replaceChildren(raw(`${job.model} \xB7 GPU ${job.gpu} \xB7 ${job.level}`), " \xB7 ", ...requestInfo(job));
    else context.textContent = `${strategy2} \xB7 \u4E0B\u6B21\u914D\u7F6E\u9884\u89C8`;
    more.textContent = job ? "\u4EFB\u52A1\u8BE6\u60C5" : available && !readOnly ? "\u8C03\u4F18\u7B56\u7565" : "\u68C0\u67E5\u670D\u52A1\u5668\u73AF\u5883";
    more.onclick = job ? () => openHistory(job.id) : () => configure("level");
  }
  function inspect(index) {
    const job = displayed();
    inspecting = { index, id: job?.id, strategy: level.value };
    score();
    open(inspection, groups(job, level.value)[index].label, index ? `\u5019\u9009 0${index} \xB7 \u4E0E\u672C\u6B21\u9ED8\u8BA4\u57FA\u51C6\u5BF9\u7167` : "\u9ED8\u8BA4\u57FA\u51C6 \xB7 SGLang");
  }
  function workload(reset) {
    const data = item();
    get("[data-samples]").hidden = samples.disabled = !data;
    if (data) {
      samples.max = data.count;
      if (reset) samples.value = Math.min(32, data.count);
    }
    const load = data ? `\u6309\u987A\u5E8F\u5904\u7406\u524D 1 \u81F3 ${data.count} \u6761\uFF0C\u6BCF\u6279\u6700\u591A 4 \u6761\uFF0C\u6BCF\u6761\u8F93\u51FA 64 tokens\u3002\u5BA1\u6279\u540E\u4F1A\u540C\u6B65\u5B8C\u6574\u6570\u636E\u96C6\u5230 SSH \u5DE5\u4F5C\u533A\uFF0C\u6216\u590D\u7528\u5DF2\u6821\u9A8C\u7684\u526F\u672C\u3002` : "\u6BCF\u6761\u6A21\u62DF\u8BF7\u6C42\u8F93\u5165 256\u3001\u8F93\u51FA 64 tokens\u3002";
    get("#tune-workload").textContent = `${load}\u53D6\u603B\u541E\u5410\u91CF\u7684\u4E2D\u4F4D\u6570\u3002`;
  }
  function strategy() {
    const list = get("[data-plan]");
    list.replaceChildren();
    for (const trial of groups(null, level.value)) {
      const row = el(list, "div", null, "tune-trial");
      el(row, "strong", trial.label);
      showFlags(row, trial);
    }
  }
  dataset.onchange = () => {
    workload(true);
    paint();
  };
  level.onchange = () => {
    strategy();
    paint();
  };
  model.onchange = gpu.onchange = samples.oninput = paint;
  workload(false);
  strategy();
  async function resources(token) {
    start.disabled = true;
    const detail = get("[data-source]");
    detail.hidden = true;
    summary.dataset.state = "loading";
    summary.textContent = resourceProblem = "\u6B63\u5728\u6838\u5BF9\u8FD0\u884C\u5668\u3001\u6A21\u578B\u4E0E\u663E\u5361\u5360\u7528\u2026";
    paint();
    try {
      const data = await request("/tune/resources");
      if (!current(token)) return;
      info = data;
      if (data.source) {
        const { pythonPath, commit, dirty } = data.source;
        detail.replaceChildren(
          "SGLang \u6E90\u7801\uFF1A",
          raw(pythonPath),
          " \xB7 ",
          "Git\uFF1A",
          commit ? raw(commit) : "\u63D0\u4EA4\u672A\u77E5",
          " \xB7 ",
          dirty == null ? "\u4FEE\u6539\u72B6\u6001\u672A\u77E5" : dirty ? "\u6E90\u7801\u5305\u6709\u4FEE\u6539" : "\u6E90\u7801\u5305\u65E0\u4FEE\u6539",
          " \xB7 ",
          "\u57FA\u51C6\u6A21\u5757\uFF1A",
          data.benchmark ? raw(data.benchmark) : "\u672A\u68C0\u6D4B\u5230"
        );
        if (data.source.sharedPaths) detail.append(" \xB7 ", "\u5DF2\u6388\u6743\u4ED3\u5E93\u5916\u8DEF\u5F84\uFF1A", raw(data.source.sharedPaths.split("\n").join(" \xB7 ")));
        detail.hidden = false;
      }
      fill(model, data.models.filter((row) => row.ready).map((row) => [row.path, row.path]));
      fill(gpu, data.gpus.filter((row) => !row.busy).map((row) => [`#${row.index} \xB7 ${row.name} \xB7 ${row.freeMiB} MiB`, row.index]));
      const previous = dataset.value;
      fill(dataset, [["\u6A21\u62DF\u8BF7\u6C42\uFF08\u9ED8\u8BA4\uFF09", ""], ...(data.datasets || []).map((item2) => [
        `${item2.builtin ? "\u5185\u7F6E" : "\u4E0A\u4F20"} \xB7 ${item2.name} \xB7 ${item2.count} \u6761 \xB7 ${item2.id.slice(0, 12)}`,
        item2.id
      ])]);
      workload(previous !== dataset.value);
      if (previous && !dataset.value) notice("\u539F\u6570\u636E\u96C6\u5DF2\u4E0D\u53EF\u7528\uFF0C\u5DF2\u5207\u6362\u4E3A\u6A21\u62DF\u8BF7\u6C42\u3002\u8BF7\u91CD\u65B0\u6838\u5BF9\u8D1F\u8F7D\u3002");
      start.disabled = Boolean(data.sourceIssue) || !data.tunable || model.disabled || gpu.disabled || Boolean(config.sourcePath && !data.source);
      summary.dataset.state = start.disabled ? "blocked" : "ready";
      if (start.disabled) {
        summary.textContent = resourceProblem = data.sourceIssue ? `${data.sourceIssue.message} \u8BF7\u5728\u670D\u52A1\u5668\u73AF\u5883\u4E2D\u91CD\u65B0\u68C0\u6D4B\u3002` : data.checks.filter((row) => !row.ok).map((row) => `${row.label}\uFF1A${row.detail}`).join(" \xB7 ") || "\u6CA1\u6709\u53EF\u7528\u6A21\u578B\u6216\u7A7A\u95F2\u663E\u5361\u3002";
      } else {
        resourceProblem = "";
        summary.replaceChildren("\u73AF\u5883\u5C31\u7EEA", " \xB7 ", `SGLang ${data.version || "\u672A\u8BC6\u522B\u7248\u672C"}`, " \xB7 ", raw(data.python));
      }
    } catch (error) {
      if (!current(token)) return;
      summary.dataset.state = "error";
      summary.textContent = resourceProblem = error.message;
    }
    paint();
  }
  async function jobs(token, source = "history") {
    clear();
    refresh.disabled = loadMore.disabled = true;
    let tracking = source === "more" && tasks2.some(live);
    try {
      const data = await pages.load("/tune/list", () => current(token), source === "more");
      if (!current(token)) return;
      tracking = data.items.some(live);
      const previous = tasks2;
      if (source === "poll" && hasMore === data.hasMore && previous.length === data.items.length && data.items.every((job, i) => unchanged(job, previous[i]))) return;
      const wasTracking = previous.some(live);
      tasks2 = data.items;
      hasMore = data.hasMore;
      if (receipt && tasks2.some((job) => job.id === receipt.id && (receipt.started || !live(job)))) notice();
      if (detailId && !tasks2.some((job) => job.id === detailId)) {
        detailId = null;
        if (canvas.isOpen() && !records.hidden) openHistory();
      }
      for (let i = 0; i < tasks2.length; i++) {
        const job = tasks2[i];
        if (previous[i] && unchanged(job, previous[i])) continue;
        const card = report(job, readOnly ? null : cancel, compare);
        card.dataset.job = job.id;
        if (history.children[i]) history.children[i].replaceWith(card);
        else history.append(card);
      }
      while (history.childElementCount > tasks2.length) history.lastElementChild.remove();
      if (!tasks2.length) el(history, "p", "\u5F53\u524D\u5DE5\u4F5C\u533A\u6682\u65E0\u8C03\u4F18\u4EFB\u52A1\u3002\u5B8C\u6210\u8C03\u4F18\u540E\uFF0C\u53EF\u5728\u8FD9\u91CC\u5BF9\u6BD4\u5404\u7EC4\u53C2\u6570\u4E0E\u9ED8\u8BA4\u57FA\u51C6\u7684\u541E\u5410\u91CF\u3002", "tune-box muted");
      showCards();
      if (source === "more" && !detailId) history.children[previous.length]?.scrollIntoView({ block: "nearest" });
      if (canvas.isOpen() && !inspection.hidden) score();
      paint();
      if (!readOnly && !tracking && wasTracking && source !== "all") void resources(token);
    } catch (error) {
      if (current(token)) notice(`\u65E0\u6CD5\u5237\u65B0\u8C03\u4F18\u4EFB\u52A1\uFF1A${error.message}`, true);
    } finally {
      if (current(token)) {
        refresh.disabled = loadMore.disabled = false;
        if (tracking) timer = setTimeout(() => {
          if (current(token)) void jobs(token, "poll");
        }, 5e3);
      }
    }
  }
  async function effect(operation, body) {
    if (working2 || readOnly) return;
    working2 = true;
    clear();
    const token = ++epoch;
    panel.inert = true;
    notice(operation === "start" ? "\u6B63\u5728\u63D0\u4EA4\u8C03\u4F18\u4EFB\u52A1\u2026" : "\u6B63\u5728\u53D6\u6D88\u8C03\u4F18\u4EFB\u52A1\u2026");
    try {
      const job = await request(`/tune/${operation}`, { method: "POST", body });
      if (!current(token)) return;
      notice(job.reason || `\u4EFB\u52A1 ${job.id.slice(0, 12)} \xB7 ${state[job.status]}`, job.status === "failed");
      if (live(job) || job.status === "succeeded" && !job.reason) receipt = { id: job.id, started: operation === "start", active: live(job) };
      if (operation === "start") {
        selectedId = job.id;
        editing = false;
        canvas.close();
      }
    } catch (error) {
      if (current(token)) {
        notice(error.message, true);
        if (canvas.isOpen()) feedback.scrollIntoView({ block: "nearest" });
      }
    } finally {
      working2 = false;
      panel.inert = false;
      if (current(token)) await Promise.all([jobs(token, "all"), resources(token)]);
    }
  }
  function cancel(id) {
    return effect("cancel", { id });
  }
  function show() {
    if (working2) return;
    notice();
    if (!available) return paint();
    const token = ++epoch;
    if (readOnly) paint();
    else void resources(token);
    void jobs(token, "all");
  }
  function submit() {
    if (readOnly) return;
    const body = { model: model.value, gpu: Number(gpu.value), level: level.value, python: info.python };
    if (dataset.value) {
      if (!samples.reportValidity()) return;
      body.datasetId = dataset.value;
      body.samples = samples.valueAsNumber;
    }
    if (info.source) {
      body.sourcePath = info.source.pythonPath;
      body.sourceHash = info.source.fingerprint;
      if (info.source.sharedPaths) body.sharedPaths = info.source.sharedPaths;
    }
    return effect("start", body);
  }
  start.onclick = submit;
  get("[data-reload]").onclick = show;
  refresh.onclick = () => {
    notice();
    void jobs(epoch);
  };
  loadMore.onclick = () => {
    notice();
    void jobs(epoch, "more");
  };
  show.leave = () => {
    ++epoch;
    clear();
  };
  return show;
}

// src/knowledge-view.html
var knowledge_view_default2 = '<section class="kb-view">\n  <header class="page-head">\n    <div>\n      <h1>\u516C\u5F00\u7ECF\u9A8C</h1>\n      <p class="muted">L3 \u6DF1\u5EA6\u5B9E\u9A8C\u4F1A\u79BB\u7EBF\u68C0\u7D22\u968F\u63D2\u4EF6\u63D0\u4F9B\u7684\u7ECF\u9A8C\uFF0C\u751F\u6210\u5019\u9009\u65B9\u6848\u3002\u8FD9\u91CC\u4EC5\u5C55\u793A\u6458\u8981\u3002</p>\n    </div>\n    <button type="button" class="secondary" id="kb-setup">\n      \u524D\u5F80\u73AF\u5883\u521D\u59CB\u5316\n      <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>\n    </button>\n  </header>\n  <p class="notice" id="kb-message" role="status"></p>\n  <button type="button" class="secondary" id="kb-retry" hidden>\u91CD\u65B0\u8BFB\u53D6</button>\n  <section class="studio-split" id="kb-detail" aria-labelledby="kb-count" hidden>\n    <div class="studio-scene">\n      <div>\n        <h2 id="kb-count"></h2>\n        <p class="muted">\u6765\u6E90\uFF1AInference Techniques (lxe) \xB7 <span id="kb-license" translate="no"></span></p>\n      </div>\n      <div class="kb-map" id="kb-map">\n        <div class="kb-core"><strong id="kb-total"></strong><span>\u5339\u914D\u7ECF\u9A8C</span></div>\n        <div id="kb-stars" role="group" aria-label="\u7ECF\u9A8C\u5206\u7C7B"></div>\n      </div>\n      <div class="kb-caption">\n        <p class="muted">\u6BCF\u4E2A\u5149\u70B9\u4EE3\u8868\u4E00\u6761\u7ECF\u9A8C\uFF0C\u9009\u62E9\u661F\u7FA4\u7B5B\u9009\u5206\u7C7B\u3002</p>\n        <button type="button" id="kb-motion" class="text-button" aria-controls="kb-map">\u6682\u505C\u52A8\u6548</button>\n      </div>\n    </div>\n    <aside class="studio-pane">\n      <div class="kb-filter" role="search">\n        <label class="kb-search">\n          <span class="sr-only">\u641C\u7D22\u516C\u5F00\u7ECF\u9A8C</span>\n          <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/></svg>\n          <input type="search" id="kb-query" placeholder="\u641C\u7D22\u6807\u9898\u3001\u6458\u8981\u6216 ID" aria-controls="kb-items">\n        </label>\n        <label><span class="sr-only">\u7ECF\u9A8C\u5206\u7C7B</span><select id="kb-category" aria-controls="kb-items"></select></label>\n        <button type="button" id="kb-clear" class="text-button">\u6E05\u9664\u7B5B\u9009</button>\n      </div>\n      <div class="kb-pager">\n        <span class="muted" id="kb-range" role="status"></span>\n        <div>\n          <button type="button" class="secondary" id="kb-prev" aria-controls="kb-items">\u4E0A\u4E00\u9875</button>\n          <button type="button" class="secondary" id="kb-next" aria-controls="kb-items">\u4E0B\u4E00\u9875</button>\n        </div>\n      </div>\n      <ol id="kb-items" aria-label="\u516C\u5F00\u7ECF\u9A8C\u6761\u76EE"></ol>\n      <p class="muted" id="kb-empty" hidden>\u6CA1\u6709\u5339\u914D\u7684\u7ECF\u9A8C\uFF0C\u8BF7\u66F4\u6362\u5206\u7C7B\u6216\u641C\u7D22\u8BCD\u3002</p>\n    </aside>\n  </section>\n</section>\n';

// src/knowledge-view.js
var pageSize = 20;
function element4(type, text2, className) {
  const node = document.createElement(type);
  node.textContent = text2;
  if (className) node.className = className;
  return node;
}
function clusterMap(root, groups2, select) {
  const clusters = /* @__PURE__ */ new Map();
  const largest = groups2[0]?.[1] || 1;
  const twoRings = groups2.length > 12;
  for (const [i, [name, count]] of groups2.entries()) {
    const angle = Math.PI * 2 * i / groups2.length - Math.PI / 2;
    const radius = twoRings ? i % 2 ? 40 : 27 : 34;
    const button = element4("button", null, "kb-cluster");
    button.translate = false;
    button.type = "button";
    const x = Math.cos(angle), y = Math.sin(angle);
    button.style.left = `${50 + x * radius}%`;
    button.style.top = `${50 + y * radius}%`;
    const drift = radius === 40 ? -14 : 10;
    button.style.setProperty("--kb-dx", `${-y * drift}%`);
    button.style.setProperty("--kb-dy", `${x * drift}%`);
    button.title = `${name} (${count})`;
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-controls", "kb-items");
    button.onclick = () => select(name);
    const ns = "http://www.w3.org/2000/svg";
    const dots = document.createElementNS(ns, "svg");
    dots.setAttribute("viewBox", "-38 -38 76 76");
    dots.setAttribute("aria-hidden", "true");
    const step = Math.min(7, 33 / Math.sqrt(largest));
    for (let j = 0; j < count; j++) {
      const dot = document.createElementNS(ns, "circle");
      const distance = step * Math.sqrt(j);
      dot.setAttribute("cx", distance * Math.cos(j * 2.4));
      dot.setAttribute("cy", distance * Math.sin(j * 2.4));
      dot.setAttribute("r", j ? step * 0.58 : 4);
      dots.append(dot);
    }
    button.append(dots);
    if ((!twoRings || i % 2) && Math.abs(x) > 0.65) {
      button.append(element4("span", name, x > 0 ? "east" : "west"));
    }
    root.append(button);
    clusters.set(name, { button, dots, visible: count });
  }
  return (category, counts) => {
    for (const [name, group] of clusters) {
      const { button, dots, visible } = group;
      const count = counts.get(name) || 0;
      button.setAttribute("aria-pressed", String(name === category));
      button.classList.toggle("dim", !count);
      for (let j = Math.min(visible, count); j < Math.max(visible, count); j++) {
        dots.children[j].classList.toggle("dim", j >= count);
      }
      group.visible = count;
    }
  };
}
function mountKnowledge(panel, { request, openSetup, signal, isVisible }) {
  panel.innerHTML = knowledge_view_default2;
  const $ = (name) => panel.querySelector(`#kb-${name}`);
  const drawer = detailDrawer(panel, "\u7ECF\u9A8C\u6458\u8981");
  let items, searchIndex, matches, updateMap, loading = false, offset = 0;
  function render(start) {
    offset = start;
    const end = Math.min(start + pageSize, matches.length);
    const rows = [];
    for (let i = start; i < end; i++) {
      const { category, title, summary, id } = matches[i];
      const row = document.createElement("li");
      row.translate = false;
      const entry = element4("button");
      entry.type = "button";
      entry.append(element4("span", category, "kb-category"), element4("strong", title), element4("p", summary));
      entry.onclick = () => {
        const detail = element4("article");
        detail.translate = false;
        detail.append(element4("span", category, "kb-category"), element4("h3", title), element4("p", summary), element4("code", id));
        drawer.show(detail);
      };
      row.append(entry);
      rows.push(row);
    }
    $("items").replaceChildren(...rows);
    $("items").scrollTop = 0;
    $("empty").hidden = matches.length !== 0;
    $("range").textContent = matches.length ? `\u7B2C ${start + 1}\u2013${end} \u6761\uFF0C\u5171 ${matches.length} \u6761` : "\u5171 0 \u6761";
    $("prev").disabled = start === 0;
    $("next").disabled = end === matches.length;
  }
  function filter() {
    const category = $("category").value;
    const query = $("query").value.trim().toLowerCase();
    if (query) searchIndex ??= items.map(({ title, summary, id }) => `${title}
${summary}
${id}`.toLowerCase());
    matches = category || query ? items.filter((item, i) => (!category || item.category === category) && (!query || searchIndex[i].includes(query))) : items;
    const counts = /* @__PURE__ */ new Map();
    for (const item of matches) counts.set(item.category, (counts.get(item.category) || 0) + 1);
    $("total").textContent = matches.length;
    updateMap(category, counts);
    render(0);
  }
  async function show() {
    if (items || loading || signal.aborted) return;
    loading = true;
    $("retry").hidden = true;
    $("message").textContent = "\u6B63\u5728\u8BFB\u53D6\u516C\u5F00\u7ECF\u9A8C\u2026";
    $("message").dataset.error = "false";
    try {
      const catalog3 = await request("/knowledge/public");
      if (signal.aborted || !isVisible()) return;
      const counts = /* @__PURE__ */ new Map();
      for (const { category } of catalog3.items) counts.set(category, (counts.get(category) || 0) + 1);
      $("category").replaceChildren(
        new Option(`\u5168\u90E8\u5206\u7C7B (${catalog3.items.length})`, ""),
        ...Array.from(counts, ([category, count]) => {
          const option = new Option(`${category} (${count})`, category);
          option.translate = false;
          return option;
        })
      );
      $("count").textContent = `${catalog3.items.length} \u6761\u7ECF\u9A8C \xB7 ${counts.size} \u4E2A\u5206\u7C7B`;
      $("license").textContent = catalog3.license;
      items = catalog3.items;
      updateMap = clusterMap($("stars"), Array.from(counts).sort((a, b) => b[1] - a[1]), (name) => {
        $("category").value = $("category").value === name ? "" : name;
        filter();
      });
      filter();
      $("message").hidden = true;
      $("detail").hidden = false;
    } catch (error) {
      if (signal.aborted || !isVisible()) return;
      $("message").dataset.error = "true";
      $("message").textContent = error.message || "\u65E0\u6CD5\u8BFB\u53D6\u516C\u5F00\u7ECF\u9A8C\u3002";
      $("retry").hidden = false;
    } finally {
      loading = false;
    }
  }
  $("setup").onclick = () => openSetup();
  $("retry").onclick = show;
  $("motion").onclick = () => {
    const paused = $("map").classList.toggle("paused");
    $("motion").textContent = paused ? "\u7EE7\u7EED\u52A8\u6548" : "\u6682\u505C\u52A8\u6548";
  };
  $("category").onchange = $("query").oninput = filter;
  $("prev").onclick = () => render(offset - pageSize);
  $("clear").onclick = () => {
    $("category").value = $("query").value = "";
    filter();
  };
  $("next").onclick = () => render(offset + pageSize);
  return show;
}

// src/datasets-view.html
var datasets_view_default2 = '<header class="page-head">\n  <div><h1>\u8BC4\u6D4B\u6570\u636E</h1><p class="muted" data-target></p></div>\n  <div class="studio-ops">\n    <button type="button" class="secondary" data-refresh>\n      <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M21 11a9 9 0 1 0-2 7M21 4v7h-7"/></svg>\n      <span>\u5237\u65B0\u90E8\u7F72\u72B6\u6001</span>\n    </button>\n    <button type="button" class="primary" data-open-upload>\n      <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>\n      \u4E0A\u4F20\u4E1A\u52A1\u8BF7\u6C42\n    </button>\n  </div>\n</header>\n<div class="studio-split">\n  <section class="studio-scene" aria-labelledby="dataset-name">\n    <div class="dataset-caption">\n      <h2 id="dataset-name" translate="no"></h2>\n      <p class="muted" data-origin></p>\n    </div>\n    <svg class="studio-art" viewBox="0 0 680 510" aria-hidden="true">\n      <defs>\n        <pattern id="sync-grid" width="64" height="32" patternUnits="userSpaceOnUse">\n          <path d="M0 0L64 32M0 32L64 0" stroke="var(--grid-line)" stroke-width=".7"/>\n        </pattern>\n        <radialGradient id="sync-fall"><stop stop-color="white"/><stop offset="1" stop-color="white" stop-opacity="0"/></radialGradient>\n        <mask id="sync-fade"><ellipse cx="340" cy="370" rx="390" ry="164" fill="url(#sync-fall)"/></mask>\n        <filter id="sync-glow" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="4"/></filter>\n        <linearGradient id="sync-face" x2="1" y2="1"><stop stop-color="#4275bc"/><stop offset="1" stop-color="#14274f"/></linearGradient>\n        <linearGradient id="sync-disk"><stop stop-color="#21345b"/><stop offset=".45" stop-color="#456ead"/><stop offset="1" stop-color="#152440"/></linearGradient>\n        <g id="sync-base" stroke="currentColor" fill="none">\n          <ellipse rx="116" ry="52" opacity=".65"/>\n          <ellipse rx="129" ry="58" opacity=".43"/>\n          <ellipse rx="142" ry="64" opacity=".21" stroke-dasharray="3 6"/>\n          <ellipse rx="105" ry="48" fill="currentColor" opacity=".18" filter="url(#sync-glow)"/>\n        </g>\n        <path id="sync-line" d="M211 257h57l44-39h53l44 39h59"/>\n        <g id="sync-page" transform="skewY(16)">\n          <path d="M0 0h99l34 32v135H0Z" fill="url(#sync-face)" stroke="#acd6ff" stroke-width="1.6"/>\n          <path d="M99 0v32h34" fill="#203e73" stroke="#acd6ff"/>\n          <path d="M19 54h94" stroke="#a9cdff" stroke-width="6"/>\n          <path d="M19 70h68M19 86h94M19 102h68M19 118h94M19 134h68" stroke="#a9cdff" stroke-width="3" opacity=".65"/>\n        </g>\n        <g id="sync-drive">\n          <path d="M-87 0v38a87 35 0 0 0 174 0V0" fill="url(#sync-disk)" stroke="#6a98d3"/>\n          <ellipse rx="87" ry="35" fill="#21395e" stroke="#8abaff" stroke-width="2"/>\n          <ellipse rx="71" ry="26" stroke="#70a2d7" fill="#14274a"/>\n          <path d="M-83 26a83 32 0 0 0 166 0" fill="none" stroke="currentColor" stroke-width="2"/>\n          <circle cx="44" cy="44" r="3" fill="currentColor"/>\n        </g>\n      </defs>\n      <rect width="680" height="510" fill="url(#sync-grid)" mask="url(#sync-fade)"/>\n      <use href="#sync-base" x="168" y="326"/>\n      <use href="#sync-base" x="512" y="326"/>\n      <g fill="none" stroke="currentColor">\n        <g class="sync-lines" opacity=".45">\n          <use href="#sync-line"/><use href="#sync-line" y="16"/><use href="#sync-line" y="32"/>\n        </g>\n        <g class="sync-stream" stroke-width="3" stroke-dasharray="13 280">\n          <use href="#sync-line"/><use href="#sync-line" y="16"/><use href="#sync-line" y="32"/>\n        </g>\n      </g>\n      <g class="sync-sheets">\n        <use href="#sync-page" x="65" y="124"/><use href="#sync-page" x="77" y="136"/>\n        <use href="#sync-page" x="89" y="148"/><use href="#sync-page" x="101" y="160"/>\n      </g>\n      <g transform="translate(512 0)">\n        <use href="#sync-drive" y="267"/><use href="#sync-drive" y="220"/><use href="#sync-drive" y="173"/>\n        <g stroke="currentColor" fill="none">\n          <ellipse cy="172" rx="24" ry="8"/><ellipse cy="172" rx="39" ry="14" opacity=".72"/>\n          <ellipse cy="172" rx="54" ry="20" opacity=".44"/>\n        </g>\n        <circle cy="172" r="5" fill="currentColor"/>\n      </g>\n      <g text-anchor="middle" fill="var(--text)">\n        <text x="168" y="430">AGH \u672C\u5730</text>\n        <text x="512" y="430">SSH \u5DE5\u4F5C\u533A</text>\n        <text x="340" y="181" fill="currentColor" data-transfer></text>\n      </g>\n    </svg>\n    <p class="muted" data-hint></p>\n  </section>\n  <aside class="studio-pane" aria-labelledby="datasets-title">\n    <header class="dataset-heading">\n      <h2 id="datasets-title">\u672C\u5730\u6570\u636E\u96C6</h2>\n      <span class="muted" data-total></span>\n    </header>\n    <p role="status" data-status hidden></p>\n    <div data-list></div>\n    <div class="dataset-detail" hidden>\n      <div class="dataset-heading">\n        <h3>\u90E8\u7F72\u5230\u5DE5\u4F5C\u533A</h3>\n        <span class="studio-badge" data-copy></span>\n      </div>\n      <p class="muted" data-workspace translate="no"></p>\n      <code class="muted" data-digest translate="no"></code>\n      <p class="muted" data-scope></p>\n      <p class="muted" id="datasets-retention" hidden>\u79FB\u9664\u4EC5\u5220\u9664\u5F53\u524D AGH \u914D\u7F6E\u4E2D\u7684\u4E0A\u4F20\u6570\u636E\uFF0C\u670D\u52A1\u5668\u526F\u672C\u548C\u5DF2\u6709\u4EFB\u52A1\u5747\u4FDD\u7559\u3002</p>\n    </div>\n    <div class="dataset-actions">\n      <button type="button" class="text-button" data-remove aria-describedby="dataset-name datasets-retention" hidden>\u79FB\u9664\u672C\u5730\u6570\u636E</button>\n      <button type="button" class="primary" data-deploy aria-describedby="dataset-name" disabled>\u4E00\u952E\u90E8\u7F72</button>\n      <button type="button" class="secondary" data-next></button>\n    </div>\n    <p role="status" class="notice" data-message hidden></p>\n  </aside>\n</div>\n<dialog class="studio-detail dataset-upload" aria-labelledby="upload-title">\n  <header class="dataset-heading">\n    <h2 id="upload-title">\u4E0A\u4F20\u4E1A\u52A1\u8BF7\u6C42</h2>\n    <button class="text-button" type="button" data-close aria-label="\u5173\u95ED\u4E0A\u4F20\u9762\u677F">\n      <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M6 6l12 12M6 18 18 6"/></svg>\n    </button>\n  </header>\n  <section>\n    <p class="muted" id="upload-help">\u4E1A\u52A1\u8BF7\u6C42\u4EC5\u7528\u4E8E L1 / L2 \u541E\u5410\u6D4B\u91CF\uFF0C\u4E0D\u8BC4\u4F30\u7B54\u6848\u8D28\u91CF\u3002L3 \u4ECD\u4F7F\u7528\u6807\u51C6 GSM8K\u3002</p>\n    <label class="dataset-picker">\n      <input type="file" accept=".json,.jsonl" aria-label="\u9009\u62E9 JSON \u6216 JSONL \u6587\u4EF6" aria-describedby="upload-help upload-limits upload-privacy">\n      <svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>\n      <span data-file-name>\u9009\u62E9 JSON \u6216 JSONL \u6587\u4EF6</span>\n      <span class="muted" data-file-size hidden></span>\n    </label>\n    <p class="muted" id="upload-limits">UTF-8 \u7F16\u7801\uFF0C\u539F\u6587\u4EF6\u4E0D\u8D85\u8FC7 4 MiB\u3001\u6700\u591A 10,000 \u6761\u3002gzip \u538B\u7F29\u540E\u4E0A\u9650\u4E3A 512 KiB\uFF0C\u8D85\u8FC7 40 KiB \u9700\u9010\u7247\u6388\u6743\u3002</p>\n    <p id="upload-privacy"><strong>\u8BF7\u4EC5\u4E0A\u4F20\u5DF2\u8131\u654F\u7684\u6570\u636E\u3002</strong>\u5BA1\u6279\u540E\u4FDD\u5B58\u5230\u5F53\u524D AGH \u914D\u7F6E\uFF0C\u4E0D\u4F1A\u81EA\u52A8\u53D1\u9001\u5230\u670D\u52A1\u5668\u3002</p>\n    <details>\n      <summary>\u6587\u4EF6\u683C\u5F0F\u4E0E\u793A\u4F8B</summary>\n      <p>\u6BCF\u6761\u8BF7\u6C42\u53EA\u9009 prompt\u3001question \u6216 messages \u4E2D\u7684\u4E00\u79CD\u3002\u53EF\u9644\u5E26 answer\uFF0C\u4F46\u8C03\u4F18\u4F1A\u5FFD\u7565\u5B83\u3002messages \u4E2D\u7684\u89D2\u8272\u9650 system\u3001user\u3001assistant\uFF0C\u6700\u540E\u4E00\u6761\u5FC5\u987B\u662F user\u3002</p>\n      <p class="muted">JSON \xB7 \u4E00\u4E2A\u6570\u7EC4</p>\n      <pre>[\n  {"prompt":"\u7528\u4E00\u53E5\u8BDD\u4ECB\u7ECD\u676D\u5DDE\u3002"},\n  {"question":"\u5982\u4F55\u7533\u8BF7\u9000\u8D27\uFF1F","answer":"\u5728\u8BA2\u5355\u9875\u63D0\u4EA4\u7533\u8BF7\u3002"}\n]</pre>\n      <p class="muted">JSONL \xB7 \u6BCF\u884C\u4E00\u4E2A\u5BF9\u8C61</p>\n      <pre>{"prompt":"\u628A\u8FD9\u53E5\u8BDD\u8BD1\u6210\u82F1\u6587\uFF1A\u660E\u5929\u89C1\u3002"}\n{"messages":[{"role":"system","content":"\u4F60\u662F\u5BA2\u670D\u3002"},{"role":"user","content":"\u8BA2\u5355\u53D1\u8D27\u4E86\u5417\uFF1F"}]}</pre>\n    </details>\n  </section>\n  <footer>\n    <div class="studio-ops">\n      <button type="button" class="secondary" data-close>\u53D6\u6D88</button>\n      <button type="button" class="primary" data-upload disabled>\u4E0A\u4F20\u5230 AGH</button>\n    </div>\n  </footer>\n</dialog>\n<template>\n  <article>\n    <button type="button" data-pick>\n      <span class="dataset-symbol" aria-hidden="true">\n        <svg class="icon" viewBox="0 0 24 24">\n          <g class="dataset-builtin"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14a8 3 0 0 0 16 0V5M4 12a8 3 0 0 0 16 0"/></g>\n          <path class="dataset-file" d="M6 2h8l5 5v14H5V2Zm8 0v6h5M9 12h6m-6 4h4"/>\n        </svg>\n      </span>\n      <span class="dataset-summary">\n        <strong translate="no"></strong>\n        <span class="muted" data-size></span>\n      </span>\n      <span class="studio-badge" data-state></span>\n    </button>\n  </article>\n</template>\n';

// src/dataset-format.js
var maxSource = 4 * 1024 * 1024;
var maxCanonical = 8 * 1024 * 1024;
var maxCompressed = 512 * 1024;
var maxRows = 1e4;
var partSize = 40 * 1024;
var filename = (value) => typeof value === "string" && value.length <= 180 && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}/\\]/u.test(value) && /.+\.jsonl?$/i.test(value);
var text = (value) => typeof value === "string" && value.trim() && !/[\0\p{Cs}]/u.test(value);
function normalize2(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > maxRows) throw Error("\u8BF7\u63D0\u4F9B 1 \u81F3 10000 \u6761\u8BF7\u6C42\u3002");
  return rows.map((row, index) => {
    const fail = (message) => {
      throw Error(`\u7B2C ${index + 1} \u6761\u8BF7\u6C42\uFF1A${message}`);
    };
    if (!row || typeof row !== "object" || ["prompt", "question", "messages"].filter((key) => Object.hasOwn(row, key)).length !== 1) {
      fail("\u8BF7\u4EC5\u63D0\u4F9B prompt\u3001question \u6216 messages \u4E2D\u7684\u4E00\u79CD\u8F93\u5165\u3002");
    }
    if (!Object.hasOwn(row, "messages")) {
      const prompt = row.prompt ?? row.question;
      if (!text(prompt)) fail("\u63D0\u793A\u8BCD\u4E0D\u80FD\u4E3A\u7A7A\u6216\u5305\u542B\u65E0\u6548\u5B57\u7B26\u3002");
      return { prompt };
    }
    if (!Array.isArray(row.messages) || row.messages.at(-1)?.role !== "user") fail("messages \u5FC5\u987B\u662F\u4EE5 user \u6D88\u606F\u7ED3\u5C3E\u7684\u6570\u7EC4\u3002");
    return { messages: row.messages.map((entry) => {
      if (!["user", "assistant", "system"].includes(entry?.role) || !text(entry.content)) fail("\u6D88\u606F\u9700\u542B\u5408\u6CD5 role \u548C\u975E\u7A7A\u6587\u672C content\u3002");
      return { role: entry.role, content: entry.content };
    }) };
  });
}
function partIdentity({ token, datasetId, name, count, bytes, part, parts }) {
  return JSON.stringify([token, datasetId, name, count, bytes, part, parts]);
}

// src/dataset-upload.js
function parse(source, lines) {
  if (lines) {
    const rows = [];
    for (const [index, line] of source.split(/\r?\n/).entries()) {
      if (!line.trim()) continue;
      if (rows.length === maxRows) throw Error("\u6700\u591A\u652F\u6301 10000 \u6761\u8BF7\u6C42\u3002");
      try {
        rows.push(JSON.parse(line));
      } catch {
        throw Error(`JSONL \u7B2C ${index + 1} \u884C\u683C\u5F0F\u9519\u8BEF\u3002`);
      }
    }
    return rows;
  }
  let value;
  try {
    value = JSON.parse(source);
  } catch {
    throw Error("JSON \u683C\u5F0F\u9519\u8BEF\uFF0C\u8BF7\u63D0\u4F9B\u8BF7\u6C42\u6570\u7EC4\u3002");
  }
  return Array.isArray(value) ? value : [value];
}
async function prepareUpload(file, request, onProgress) {
  if (!filename(file?.name)) throw Error("\u8BF7\u9009\u62E9\u6587\u4EF6\u540D\u4E0D\u8D85\u8FC7 180 \u5B57\u7B26\u7684 .json \u6216 .jsonl \u6587\u4EF6\u3002");
  if (!file.size || file.size > maxSource) throw Error("\u6587\u4EF6\u4E0D\u80FD\u4E3A\u7A7A\u6216\u8D85\u8FC7 4 MiB\u3002");
  if (!globalThis.crypto?.subtle || !globalThis.CompressionStream) throw Error("\u8BF7\u4F7F\u7528\u652F\u6301\u5B89\u5168\u4E0A\u4F20\u7684\u65B0\u7248\u6D4F\u89C8\u5668\uFF0C\u901A\u8FC7 localhost \u6216 HTTPS \u8BBF\u95EE AGH\u3002");
  let source;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    throw Error("\u65E0\u6CD5\u8BFB\u53D6\u6587\u4EF6\uFF0C\u8BF7\u4F7F\u7528 UTF-8 \u7F16\u7801\u3002");
  }
  const rows = normalize2(parse(source, /\.jsonl$/i.test(file.name)));
  const encoder = new TextEncoder();
  const data = encoder.encode(JSON.stringify(rows));
  if (data.length > maxCanonical) throw Error("\u89C4\u8303\u5316\u540E\u7684\u8BF7\u6C42\u8D85\u8FC7 8 MiB\uFF0C\u8BF7\u62C6\u5206\u540E\u518D\u4E0A\u4F20\u3002");
  const compressed = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
  if (compressed.length > maxCompressed) throw Error("\u538B\u7F29\u540E\u8D85\u8FC7 512 KiB\uFF0C\u8BF7\u62C6\u5206\u540E\u518D\u4E0A\u4F20\u3002");
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const datasetId = Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
  const { key, token } = await request("/datasets/key");
  const aes = await crypto.subtle.importKey("raw", Uint8Array.from(atob(key), (c) => c.charCodeAt(0)), "AES-GCM", false, ["encrypt"]);
  const parts = Math.ceil(compressed.length / partSize);
  for (let part = 1; part <= parts; part++) {
    const meta = { token, datasetId, name: file.name, count: rows.length, bytes: data.length, part, parts };
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(partIdentity(meta)) },
      aes,
      compressed.subarray((part - 1) * partSize, part * partSize)
    );
    const frame = new Uint8Array(12 + cipher.byteLength);
    frame.set(iv);
    frame.set(new Uint8Array(cipher), 12);
    const body = { ...meta, payload: btoa(String.fromCharCode(...frame)) };
    onProgress?.(part, parts);
    if (part === parts) return body;
    const accepted = await request("/datasets/upload", { method: "POST", body });
    if (accepted.received !== part) throw Error("\u5206\u7247\u56DE\u6267\u4E0D\u5339\u914D\uFF0C\u672A\u5B8C\u6210\u5BFC\u5165\u3002\u8BF7\u91CD\u65B0\u4E0A\u4F20\u3002");
  }
}

// src/datasets-view.js
function size(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1048576).toFixed(2)} MiB`;
}
function mountDatasets(panel, { signal, request, settings, isVisible, openSetup, openTune }) {
  panel.innerHTML = datasets_view_default2;
  const get = (selector) => panel.querySelector(selector);
  const list = get("[data-list]"), file = get("input"), upload = get("[data-upload]"), refresh = get("[data-refresh]");
  const drawer = get("dialog"), openUpload = get("[data-open-upload]"), actions = get(".dataset-actions");
  const deploy = get("[data-deploy]"), remove = get("[data-remove]"), next = get("[data-next]");
  const art = get(".studio-art"), detail = get(".dataset-detail");
  const fileName = get("[data-file-name]"), fileSize = get("[data-file-size]");
  const pickerLabel = "\u9009\u62E9 JSON \u6216 JSONL \u6587\u4EF6";
  const message = get("[data-message]"), status = get("[data-status]");
  const config = settings();
  const managed = config.managed && config.ready !== false && !config.paused;
  if (managed) get("[data-target]").translate = false;
  get("[data-target]").textContent = managed ? `SSH \xB7 ${config.user ? config.user + "@" : ""}${config.host}:${config.port}` : config.paused ? "SSH \u5DF2\u65AD\u5F00\u3002\u53EF\u79BB\u7EBF\u7BA1\u7406\u6570\u636E\uFF0C\u91CD\u65B0\u8FDE\u63A5\u540E\u518D\u90E8\u7F72\u5230\u5DE5\u4F5C\u533A\u3002" : "\u53EF\u79BB\u7EBF\u7BA1\u7406\u6570\u636E\u3002\u90E8\u7F72\u524D\uFF0C\u8BF7\u5728\u670D\u52A1\u5668\u73AF\u5883\u4E2D\u521D\u59CB\u5316 SSH \u5DE5\u4F5C\u533A\u3002";
  if (managed) get("[data-workspace]").textContent = config.workspace;
  else {
    refresh.querySelector("span").textContent = "\u5237\u65B0\u6570\u636E\u96C6";
    deploy.className = "secondary";
  }
  next.textContent = managed ? "\u8FDB\u5165\u53C2\u6570\u8C03\u4F18" : config.paused ? "\u524D\u5F80\u670D\u52A1\u5668\u73AF\u5883" : "\u914D\u7F6E\u670D\u52A1\u5668\u73AF\u5883";
  next.onclick = managed ? openTune : openSetup;
  let epoch = 0, pending2 = "", loading = false, items, selected;
  const copies = /* @__PURE__ */ new Map();
  const current = (token) => token === epoch && !signal.aborted && isVisible();
  function notice(node, text2 = "", error = false) {
    node.textContent = text2;
    node.hidden = !text2;
    node.dataset.error = String(error);
  }
  function receipt(name, text2) {
    notice(message, text2);
    message.prepend(raw(name), " \xB7 ");
  }
  function showFile() {
    const selected2 = file.files[0];
    fileName.replaceChildren(selected2 ? raw(selected2.name) : pickerLabel);
    fileSize.hidden = !selected2;
    fileSize.textContent = selected2 ? `${size(selected2.size)} \xB7 \u91CD\u65B0\u9009\u62E9` : "";
  }
  function copyState(id) {
    if (!managed) return "\u672A\u8FDE\u63A5\u5DE5\u4F5C\u533A";
    if (pending2 === "deploy" && id === selected.id) return "\u7B49\u5F85\u56DE\u6267";
    if (loading) return "\u6821\u9A8C\u4E2D";
    if (!copies.has(id)) return "\u72B6\u6001\u672A\u77E5";
    return copies.get(id) ? "\u5DF2\u90E8\u7F72 \xB7 \u5DF2\u6821\u9A8C" : "\u672A\u90E8\u7F72";
  }
  function badge(node, id) {
    node.textContent = copyState(id);
    node.dataset.tone = copies.get(id) ? "ready" : managed ? "live" : "";
  }
  function controls() {
    const busy = Boolean(pending2);
    file.disabled = busy;
    openUpload.disabled = busy || !items;
    upload.disabled = openUpload.disabled || !file.files.length;
    for (const close of drawer.querySelectorAll("[data-close]")) close.disabled = busy;
    refresh.disabled = busy || loading;
    next.disabled = remove.disabled = busy;
    message.toggleAttribute("data-pending", busy);
    for (const row of list.children) {
      row.querySelector("[data-pick]").disabled = busy;
      badge(row.querySelector("[data-state]"), row.dataset.id);
    }
    showCopy(busy);
  }
  function showCopy(busy = false) {
    const ready = selected && copies.get(selected.id);
    art.toggleAttribute("data-waiting", pending2 === "deploy");
    detail.hidden = !selected;
    deploy.hidden = !selected || ready;
    deploy.disabled = busy || loading || !managed || !selected || ready;
    remove.hidden = !selected || selected.builtin;
    next.className = ready || !managed ? "primary" : "text-button";
    art.dataset.tone = ready ? "ready" : managed && selected ? "live" : "";
    get("[data-transfer]").textContent = !selected ? "" : ready ? "\u526F\u672C\u5DF2\u6821\u9A8C" : !managed ? "\u79BB\u7EBF" : copyState(selected.id);
    get("[data-hint]").textContent = !selected ? "" : ready ? "\u5185\u5BB9\u76F8\u540C\u7684\u526F\u672C\u53EF\u590D\u7528\uFF0C\u4E0D\u4F1A\u8986\u76D6\u5176\u4ED6\u7248\u672C\u3002" : managed ? "\u7ECF AGH \u5BA1\u6279\u540E\uFF0C\u901A\u8FC7 SSH \u540C\u6B65\u5230\u6307\u5B9A\u5DE5\u4F5C\u533A\u3002" : "\u53EF\u79BB\u7EBF\u7BA1\u7406\u672C\u5730\u6570\u636E\u96C6\u3002";
    if (selected) badge(get("[data-copy]"), selected.id);
  }
  function select(item) {
    selected = item;
    get("#dataset-name").textContent = item?.name ?? "";
    const origin = get("[data-origin]");
    origin.replaceChildren();
    if (item) {
      origin.append(`${item.count} \u6761`, " \xB7 ", item.builtin ? "\u5185\u7F6E \xB7 OpenAI GSM8K \xB7 MIT \u8BB8\u53EF \xB7 \u79BB\u7EBF\u53EF\u7528 \xB7 L1 / L2 / L3" : "\u7528\u6237\u4E0A\u4F20 \xB7 \u4EC5 L1 / L2");
      get("[data-digest]").textContent = `SHA-256 \xB7 ${item.id}`;
      get("[data-scope]").textContent = item.builtin ? "L3 \u59CB\u7EC8\u4F7F\u7528\u6807\u51C6 GSM8K\u3002" : "\u4E1A\u52A1\u8BF7\u6C42\u4EC5\u7528\u4E8E\u541E\u5410\u6D4B\u91CF\uFF0C\u4E0D\u8BC4\u4F30\u7B54\u6848\u8D28\u91CF\u3002";
      get("#datasets-retention").hidden = item.builtin;
    }
  }
  function render(id) {
    const chosen = items.find((item) => item.id === id) ?? items[0];
    get("[data-total]").textContent = `\u5171 ${items.length} \u4EFD`;
    const template2 = get("template").content.firstElementChild;
    list.replaceChildren(...items.map((item) => {
      const row = template2.cloneNode(true);
      row.dataset.id = item.id;
      row.toggleAttribute("data-builtin", item.builtin);
      const title = row.querySelector("strong");
      title.id = `dataset-${item.id}`;
      title.textContent = item.name;
      row.setAttribute("aria-labelledby", title.id);
      row.querySelector("[data-size]").textContent = `${item.count} \u6761 \xB7 ${size(item.bytes)}`;
      const pick = row.querySelector("[data-pick]");
      pick.setAttribute("aria-pressed", String(item === chosen));
      pick.onclick = () => {
        if (selected === item) return;
        list.querySelector("[aria-pressed=true]").setAttribute("aria-pressed", "false");
        pick.setAttribute("aria-pressed", "true");
        notice(message);
        select(item);
        showCopy();
      };
      return row;
    }));
    select(chosen);
    controls();
    list.scrollTop = chosen === items[0] ? 0 : list.querySelector("[aria-pressed=true]").offsetTop;
  }
  async function show() {
    const token = ++epoch;
    const previous = selected?.id;
    items = void 0;
    pending2 = "";
    loading = true;
    copies.clear();
    list.replaceChildren();
    get("[data-total]").textContent = "";
    select();
    controls();
    notice(message);
    notice(status, "\u6B63\u5728\u8BFB\u53D6\u672C\u5730\u6570\u636E\u96C6\u2026");
    try {
      const data = await request("/datasets");
      if (!current(token)) return;
      items = data.items;
      render(previous);
      notice(status);
      if (managed) {
        const { ids } = await request("/datasets/status");
        if (!current(token)) return;
        for (const item of data.items) copies.set(item.id, false);
        for (const id of ids) copies.set(id, true);
      }
    } catch (error) {
      if (current(token)) notice(status, `${items ? "\u65E0\u6CD5\u6821\u9A8C\u90E8\u7F72\u72B6\u6001" : "\u65E0\u6CD5\u8BFB\u53D6\u6570\u636E\u96C6"}\uFF1A${error.message}`, true);
    } finally {
      if (current(token)) {
        loading = false;
        controls();
      }
    }
  }
  async function effect(action2, item) {
    const token = epoch;
    pending2 = action2;
    controls();
    notice(message, action2 === "upload" ? "\u6B63\u5728\u51C6\u5907\u4E0A\u4F20\u2026" : action2 === "deploy" ? "\u6B63\u5728\u7B49\u5F85\u90E8\u7F72\u5BA1\u6279\u4E0E\u6821\u9A8C\u56DE\u6267\u2026" : "\u6B63\u5728\u7B49\u5F85 AGH \u5BA1\u6279\u2026");
    try {
      if (action2 === "upload") {
        const body = await prepareUpload(file.files[0], request, (part, total) => {
          if (!current(token)) throw new DOMException("\u5DF2\u79BB\u5F00\u8BC4\u6D4B\u6570\u636E\u9875", "AbortError");
          if (drawer.open) closeDrawer();
          notice(message, `\u4E0A\u4F20\u7B2C ${part} / ${total} \u7247 \xB7 \u8BF7\u5728 AGH \u4E2D\u9010\u6B21\u6388\u6743\u3002`);
        });
        if (!current(token)) return;
        const result = await request("/datasets/upload", { method: "POST", body });
        if (!current(token)) return;
        if (!items.some((row) => row.id === result.item.id)) items = [result.item, ...items];
        file.value = "";
        showFile();
        render(result.item.id);
        receipt(result.item.name, result.reused ? "\u5185\u5BB9\u76F8\u540C\uFF0C\u5DF2\u590D\u7528\u672C\u5730\u6570\u636E\u3002" : "\u5DF2\u4FDD\u5B58\u5230\u5F53\u524D AGH \u914D\u7F6E\u3002");
      } else {
        const result = await request(`/datasets/${action2}`, { method: "POST", body: { datasetId: item.id } });
        if (!current(token)) return;
        if (action2 === "deploy") {
          copies.set(result.id, true);
          receipt(item.name, result.reused ? "\u5DF2\u6821\u9A8C\u5E76\u590D\u7528\u670D\u52A1\u5668\u526F\u672C\u3002" : "\u5DF2\u90E8\u7F72\u5230\u5F53\u524D\u5DE5\u4F5C\u533A\u3002");
        } else {
          items = items.filter((row) => row.id !== item.id);
          render();
          receipt(item.name, "\u5DF2\u4ECE\u672C\u5730\u79FB\u9664\u3002\u670D\u52A1\u5668\u526F\u672C\u548C\u5DF2\u6709\u4EFB\u52A1\u5747\u4FDD\u7559\u3002");
        }
      }
    } catch (error) {
      if (current(token)) notice(message, error.message, true);
    } finally {
      if (current(token)) {
        pending2 = "";
        controls();
      }
    }
  }
  function closeDrawer() {
    drawer.close();
    actions.after(message);
  }
  function cancelUpload() {
    if (pending2) return;
    file.value = "";
    showFile();
    notice(message);
    closeDrawer();
    upload.disabled = true;
  }
  openUpload.onclick = () => {
    notice(message);
    drawer.querySelector("footer").prepend(message);
    drawer.showModal();
  };
  drawer.oncancel = (event) => {
    event.preventDefault();
    cancelUpload();
  };
  for (const close of drawer.querySelectorAll("[data-close]")) close.onclick = cancelUpload;
  signal.addEventListener("abort", () => drawer.close(), { once: true });
  deploy.onclick = () => effect("deploy", selected);
  remove.onclick = () => effect("remove", selected);
  file.onchange = () => {
    showFile();
    notice(message);
    upload.disabled = !file.files.length;
  };
  upload.onclick = () => effect("upload");
  refresh.onclick = show;
  return show;
}

// src/workbench.js
var connectionLabels = {
  connected: "\u5DF2\u8FDE\u63A5\uFF08\u4E0A\u6B21\u68C0\u6D4B\u901A\u8FC7\uFF09",
  pending: "\u5F85\u521D\u59CB\u5316",
  unchecked: "\u5F85\u68C0\u6D4B",
  disconnected: "\u5DF2\u65AD\u5F00",
  error: "\u8FDE\u63A5\u5F02\u5E38"
};
var remotePages = ["tune", "experiments", "tasks", "resources"];
function mountWorkbench(root, services, signal) {
  const find = (id) => root.querySelector(`#${id}`);
  const nav = find("navigation");
  const tabs2 = [...nav.querySelectorAll("button")];
  const experiments = find("experiments").firstElementChild.content;
  const feedback = find("notice");
  const status = find("connection");
  const progress = find("runtime-progress");
  const phase = find("runtime-phase");
  const meter = progress.querySelector("progress");
  const changes = new BroadcastChannel("agh-paa-settings");
  signal.addEventListener("abort", () => changes.close(), { once: true });
  let config, scope, active2, runtimeJob, effectPending = false, syncPending = false, navigation = 0;
  const pages = {};
  function notice(message = "", failed = false) {
    feedback.textContent = message;
    feedback.dataset.error = String(failed);
    feedback.hidden = !message;
  }
  function showTarget() {
    const state2 = config.host ? config.connection || (config.managed && config.ready === false ? "pending" : "unchecked") : "none";
    const label2 = state2 === "error" && config.paused ? "\u5DF2\u65AD\u5F00 \xB7 \u8FDE\u63A5\u5F02\u5E38" : connectionLabels[state2];
    status.dataset.state = state2;
    status.textContent = config.host ? `${label2} \xB7 SSH \xB7 ${config.host}` : config.configured ? "\u672C\u673A\u73AF\u5883" : "\u672A\u914D\u7F6E SSH";
    status.title = config.host ? "SSH \u6309\u9700\u8FDE\u63A5\uFF0C\u72B6\u6001\u8868\u793A\u6700\u8FD1\u4E00\u6B21\u68C0\u6D4B\u7ED3\u679C\uFF0C\u4E0D\u4EE3\u8868\u6301\u7EED\u5728\u7EBF\u3002" : "";
  }
  function recordConnection(connection, connectionDetail) {
    if (config.connection === connection && config.connectionDetail === connectionDetail) return;
    config = { ...config, connection, connectionDetail };
    showTarget();
    pages.setup.connection();
    changes.postMessage(null);
  }
  function blocked(page) {
    return page === "server" ? config?.paused : remotePages.includes(page) && (config?.paused || config?.mode === "none");
  }
  function clearRuntime() {
    if (!runtimeJob) return;
    runtimeJob = void 0;
    progress.hidden = true;
    phase.textContent = "";
  }
  signal.addEventListener("abort", clearRuntime, { once: true });
  const invalidRuntime = () => Object.assign(Error("\u65E0\u6CD5\u8BFB\u53D6 PAA \u670D\u52A1\u56DE\u6267\u3002"), { runtimeError: true });
  async function pollRuntime(runtime, checkCurrent) {
    const { job } = runtime;
    const path = `/runtime/status/${encodeURIComponent(job)}`;
    let previous;
    while (true) {
      if (!job || runtime?.job !== job) throw invalidRuntime();
      const percent = runtime.phase === "download" ? Math.floor(100 * runtime.received / runtime.bytes) : null;
      const label2 = runtime.phase === "check" ? "\u6B63\u5728\u68C0\u6D4B\u672C\u5730 Python \u8FD0\u884C\u65F6\u2026" : percent === null ? `\u6B63\u5728\u4E3A AGH \u4E3B\u673A\u5B89\u88C5 Python \u8FD0\u884C\u65F6 \xB7 ${runtime.platform}` : `\u6B63\u5728\u4E3A AGH \u4E3B\u673A\u4E0B\u8F7D Python \u8FD0\u884C\u65F6 \xB7 ${runtime.platform} \xB7 ${percent}%`;
      if (label2 !== previous) {
        previous = label2;
        phase.textContent = label2;
        if (percent === null) meter.removeAttribute("value");
        else meter.value = percent;
        progress.hidden = false;
      }
      await new Promise((resolve) => setTimeout(resolve, 1e3));
      checkCurrent();
      const result = await read(services, path);
      checkCurrent();
      if (result.status !== 202) return result;
      runtime = result.data?.runtime;
    }
  }
  async function request(path, options, query = read) {
    signal.throwIfAborted();
    const previous = config?.revision;
    const previousScope = scope;
    const ticket = navigation;
    const revision = path === "/settings" ? void 0 : previous;
    let result, runtimeFailure = false;
    if (options) {
      if (effectPending) throw Error("\u8BF7\u5148\u5B8C\u6210\u5F53\u524D\u64CD\u4F5C\u7684\u5BA1\u6279\u3002");
      const input = { path, ...options, revision };
      if (typeof input.body === "string") input.body = JSON.parse(input.body);
      if (input.body === void 0) delete input.body;
      effectPending = true;
      nav.inert = true;
      try {
        result = await execute(services, input, signal, (message) => {
          const dialog = find("create-dialog");
          if (dialog?.open && find("cancel-create").disabled) dialog.close();
          notice(message);
        });
        const agent = path === "/agent/test" || path === "/agent/save";
        if (agent || path === "/ai/test" || path === "/ai/save") {
          const job = result.data?.job;
          while (result.status === 202) {
            if (!job || result.data?.job !== job) throw Error("\u6D4B\u8BD5\u56DE\u6267\u65E0\u6548\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6\u914D\u7F6E\u3002");
            notice(agent ? "\u5DF2\u6279\u51C6\uFF0C\u6B63\u5728\u6D4B\u8BD5 AGH \u6A21\u578B\u2026" : "\u5DF2\u6279\u51C6\uFF0C\u6B63\u5728\u51C6\u5907 OpenCode \u5E76\u6D4B\u8BD5 DeepSeek \u8FDE\u63A5\u3002\u9996\u6B21\u4E0B\u8F7D\u7EA6 64\u201380 MB\uFF0C\u8BF7\u7A0D\u5019\u3002");
            await new Promise((resolve) => setTimeout(resolve, 800));
            signal.throwIfAborted();
            result = await read(services, `/ai/status/${encodeURIComponent(job)}`);
          }
        }
      } finally {
        effectPending = false;
        nav.inert = false;
        notice();
        if (syncPending) void syncSettings();
      }
    } else {
      result = await query(services, path, revision);
    }
    if ((!options || path === "/runtime/install") && result.status === 202 && result.data?.runtime) {
      const checkCurrent = () => {
        signal.throwIfAborted();
        if (ticket !== navigation || previous !== config?.revision || scope !== previousScope) throw Error("\u914D\u7F6E\u5DF2\u5207\u6362\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6\u3002");
      };
      checkCurrent();
      const { runtime } = result.data;
      if (!runtimeJob || runtimeJob.job !== runtime.job) {
        const done = pollRuntime(runtime, checkCurrent).finally(() => {
          if (runtimeJob?.done === done) clearRuntime();
        });
        runtimeJob = { job: runtime.job, done };
      }
      result = await runtimeJob.done;
      checkCurrent();
      if (result.status >= 400) runtimeFailure = true;
      else {
        if (result.status !== 200 || result.data?.ready !== true) throw invalidRuntime();
        result = await query(services, options ? "/runtime/info" : path, revision);
        if (result.status === 202 && result.data?.runtime) throw invalidRuntime();
      }
    }
    signal.throwIfAborted();
    if (previous !== config?.revision || scope !== previousScope) throw Error("\u914D\u7F6E\u5DF2\u5207\u6362\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6\u3002");
    const { status: status2, data } = result;
    if (status2 < 200 || status2 >= 300) {
      const detail = typeof data?.detail === "string" ? data.detail : `\u8BF7\u6C42\u5931\u8D25\uFF08HTTP ${status2}\uFF09\u3002`;
      if (status2 === 409 && revision) void syncSettings();
      else if (data?.connection === "error" && config?.host) recordConnection("error", detail);
      throw Object.assign(Error(detail), { status: status2, runtimeError: runtimeFailure || data?.runtimeError === true });
    }
    if (config?.host && !config.paused) {
      if (path.startsWith("/tune/") || path.startsWith("/l3/") || path === "/datasets/status" || path === "/datasets/deploy") {
        recordConnection(config.managed && !config.ready ? "pending" : "connected");
      } else if (path === "/settings/connect" || path === "/settings/check") {
        void syncSettings();
      }
    }
    return data;
  }
  async function show(page, id, sync = false) {
    if (effectPending || signal.aborted) return;
    const ticket = ++navigation;
    clearRuntime();
    if (sync && active2 === "experiments" && page === active2) {
      return pages.experiments.reload((latest) => {
        if (ticket !== navigation || effectPending) return false;
        if (!bind(latest)) return true;
        void show("experiments", id);
        return false;
      }, id);
    }
    if (active2 === "setup") pages.setup.leave();
    if (active2 === "experiments") pages.experiments?.leave();
    if (active2 === "tune") pages.tune?.leave?.();
    if (active2 === "tune" || active2 === "experiments") find(active2).dispatchEvent(new Event("studio-leave"));
    if (sync && page !== "knowledge") {
      if (active2) find(active2).hidden = true;
      active2 = void 0;
      notice("\u6B63\u5728\u8BFB\u53D6\u670D\u52A1\u5668\u914D\u7F6E\u2026");
      try {
        const latest = await request("/settings");
        if (ticket !== navigation) return;
        bind(latest);
      } catch (error) {
        if (ticket === navigation && !signal.aborted) notice(`\u65E0\u6CD5\u5237\u65B0\u670D\u52A1\u5668\u914D\u7F6E\uFF1A${error.message} \u8BF7\u91CD\u8BD5\u3002`, true);
        return;
      }
    }
    if (blocked(page)) page = "setup";
    active2 = page;
    notice();
    for (const tab of tabs2) {
      const selected = tab.dataset.page === page;
      tab.setAttribute("aria-current", selected ? "page" : "false");
      find(tab.dataset.page).hidden = !selected;
    }
    root.getRootNode().host.scrollTop = 0;
    pages[page](id);
  }
  async function syncSettings() {
    if (!config || signal.aborted) return;
    syncPending = effectPending;
    if (syncPending) return;
    const previous = config;
    try {
      const latest = await request("/settings");
      if (previous !== config && latest.revision === config.revision) return;
      if (effectPending) {
        syncPending = true;
        return;
      }
      if (bind(latest)) show(active2 === "datasets" || active2 === "knowledge" ? active2 : "setup");
    } catch (error) {
      if (!signal.aborted && previous === config) notice(`\u65E0\u6CD5\u540C\u6B65\u670D\u52A1\u5668\u914D\u7F6E\uFF1A${error.message}`, true);
    }
  }
  changes.onmessage = syncSettings;
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void syncSettings();
  }, { signal });
  const common = {
    request,
    signal,
    settings: () => config,
    onSaved(value, resetConnection = false) {
      bind(value, resetConnection);
      changes.postMessage(null);
      if (blocked(active2)) show("setup");
    },
    openAgent: () => show("setup", "agent"),
    openServer: () => show("server"),
    openResources: () => show("resources"),
    openSetup: () => show("setup", "login"),
    openKB: () => show("knowledge"),
    openTune: () => show("tune"),
    openDatasets: () => show("datasets"),
    openWorkspace: () => show("setup", "workspace"),
    openL3: () => show("setup", "l3"),
    reloadExperiments: () => show("experiments", void 0, true),
    openRun: (id, release = "") => show("experiments", id ? { id, release } : void 0, !id),
    newRun: (id) => {
      show("experiments");
      if (active2 === "experiments") void pages.experiments.create(id);
    }
  };
  pages.server = mountServer(find("server"), common);
  pages.setup = mountSetup(find("setup"), { ...common, connectionLabels, isVisible: () => active2 === "setup" });
  pages.knowledge = mountKnowledge(find("knowledge"), { ...common, isVisible: () => active2 === "knowledge" });
  function bind(value, resetConnection = false) {
    const reset = resetConnection || Boolean(config?.paused) !== Boolean(value.paused) || value.mode === "none" && config?.mode !== "none";
    const changed = reset || !config || config.revision !== value.revision;
    config = value;
    showTarget();
    if (reset) {
      pages.server.reset(value);
      pages.setup.reset(value);
    } else pages.setup.connection();
    if (!changed) return false;
    clearRuntime();
    for (const tab of tabs2) tab.disabled = Boolean(blocked(tab.dataset.page));
    scope?.abort();
    scope = new AbortController();
    const local = {
      ...common,
      openServer: value.managed || !value.configured ? common.openSetup : common.openServer,
      signal: AbortSignal.any([scope.signal, signal]),
      request(path, options, query) {
        local.signal.throwIfAborted();
        return request(path, options, query);
      }
    };
    pages.datasets = mountDatasets(find("datasets"), { ...local, isVisible: () => active2 === "datasets" });
    if (value.paused || value.mode === "none") {
      for (const page of remotePages) {
        find(page).replaceChildren();
        delete pages[page];
      }
      return true;
    }
    pages.tune = mountTune(find("tune"), { ...local, isVisible: () => active2 === "tune" });
    const panel = find("experiments");
    panel.replaceChildren(experiments.cloneNode(true));
    pages.experiments = mountConsole(panel, {
      ...local,
      canvas: true,
      isVisible: () => active2 === "experiments",
      notice: (...args) => {
        if (active2 === "experiments" && !local.signal.aborted) notice(...args);
      }
    });
    pages.tasks = mountTasks(find("tasks"), { ...local, isVisible: () => active2 === "tasks" });
    pages.resources = mountResources(find("resources"), local);
    return true;
  }
  for (const tab of tabs2) {
    tab.disabled = tab.dataset.page !== "server";
    tab.onclick = () => show(tab.dataset.page, void 0, true);
  }
  nav.inert = true;
  request("/settings").then((value) => {
    bind(value);
    nav.inert = false;
    show(value.paused || value.mode === "none" || value.connection === "error" ? "setup" : value.managed ? value.ready === false ? "setup" : "tune" : value.configured ? "experiments" : "setup");
  }, (error) => {
    if (signal.aborted) return;
    nav.inert = false;
    status.textContent = "\u914D\u7F6E\u8BFB\u53D6\u5931\u8D25";
    status.dataset.state = "error";
    show("server");
    notice(`\u65E0\u6CD5\u8BFB\u53D6\u670D\u52A1\u5668\u914D\u7F6E\uFF1A${error.message}`, true);
  });
}

// src/client.js
var styles = [
  console_default2,
  canvas_default,
  studio_default,
  server_view_default,
  resources_default,
  task_view_default,
  setup_view_default,
  setup_rack_default,
  knowledge_view_default,
  datasets_view_default,
  tune_view_default,
  experiment_canvas_default
].join("\n");
function Workbench({ ctx }) {
  const ref = useRef(null);
  const theme = useSyncExternalStore(ctx.theme.subscribe, ctx.theme.getSnapshot);
  const binding = useSyncExternalStore(ctx.availability.subscribe, ctx.availability.getSnapshot);
  const active2 = binding?.availability === "active";
  useEffect(() => {
    if (!active2) return;
    const host = ref.current;
    const shadow = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(styles);
    shadow.adoptedStyleSheets = [sheet];
    const root = document.createElement("div");
    root.className = "workbench";
    root.innerHTML = console_default;
    shadow.replaceChildren(root);
    const controller = new AbortController();
    bindLanguage(root, ctx.locale, controller.signal);
    mountWorkbench(root, ctx.profile.services, controller.signal);
    return () => {
      controller.abort();
      root.remove();
    };
  }, [ctx, active2, binding?.profileId, binding?.activationId, binding?.owner, binding?.integrity, binding?.packageId]);
  return active2 ? createElement("div", { ref, "data-theme": theme }) : null;
}
function apply(ctx) {
  ctx.effect(() => ctx.locale.register("@agh/paa-plugin", {
    en: { "paa.console.title": "Inference optimization" },
    "zh-CN": { "paa.console.title": "\u63A8\u7406\u4F18\u5316\u5DE5\u4F5C\u53F0" }
  }));
  ctx.homeEntries.register({
    id: "paa-workbench",
    placement: "primary",
    order: 101,
    icon: "route",
    titleKey: "paa.console.title",
    component: () => createElement(Workbench, { ctx })
  });
}
export {
  apply
};
