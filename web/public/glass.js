/*
 * Liquid Glass interactions that CSS cannot express:
 *   - the tab selection is a lens that travels between tabs;
 *   - range inputs paint their filled part with --fill.
 *
 * Both are progressive: without this file the tabs keep a static highlight and
 * the sliders keep a plain track.
 */
(function () {
    "use strict";

    /* ---------------------------------------------------------------- tabs */

    const TABS = ".tabs";

    function placeLens(container, lens, animate) {
        const active = container.querySelector('.tab[aria-selected="true"]:not(:disabled)');
        if (!active) {
            lens.style.width = "0px";
            return;
        }
        lens.classList.toggle("is-ready", animate === true);
        lens.style.width = active.offsetWidth + "px";
        lens.style.transform = "translateX(" + active.offsetLeft + "px)";
    }

    function initTabs(container) {
        if (container.querySelector(":scope > .tab-lens")) return;
        const lens = document.createElement("span");
        lens.className = "tab-lens";
        lens.setAttribute("aria-hidden", "true");
        container.prepend(lens);
        container.classList.add("has-lens");

        placeLens(container, lens, false);
        requestAnimationFrame(function () {
            requestAnimationFrame(function () {
                lens.classList.add("is-ready");
            });
        });

        const observer = new MutationObserver(function () {
            placeLens(container, lens, true);
        });
        for (const tab of container.querySelectorAll(".tab")) {
            observer.observe(tab, { attributes: true, attributeFilter: ["aria-selected", "disabled"] });
        }

        const resize = new ResizeObserver(function () {
            placeLens(container, lens, false);
        });
        resize.observe(container);
        for (const tab of container.querySelectorAll(".tab")) resize.observe(tab);
    }

    function scanTabs(root) {
        for (const container of (root || document).querySelectorAll(TABS)) initTabs(container);
    }

    /* -------------------------------------------------------------- sliders */

    function paintRange(input) {
        const min = Number(input.min || 0);
        const max = Number(input.max || 100);
        const value = Number(input.value || 0);
        const pct = max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0;
        input.style.setProperty("--fill", pct.toFixed(2) + "%");
    }

    function scanRanges(root) {
        for (const input of (root || document).querySelectorAll('input[type="range"]')) paintRange(input);
    }

    document.addEventListener("input", function (event) {
        const input = event.target;
        if (input instanceof HTMLInputElement && input.type === "range") paintRange(input);
    });

    /* The player writes .value from timeupdate, which fires no input event. */
    function watchPlayer() {
        const audio = document.getElementById("player-audio");
        const seek = document.getElementById("player-progress");
        if (!audio || !seek) return;
        const sync = function () {
            paintRange(seek);
        };
        for (const name of ["timeupdate", "durationchange", "loadedmetadata", "emptied"]) {
            audio.addEventListener(name, sync);
        }
    }

    function start() {
        scanTabs();
        scanRanges();
        watchPlayer();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", start);
    } else {
        start();
    }
})();
