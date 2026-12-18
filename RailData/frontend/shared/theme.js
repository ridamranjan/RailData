"use strict";
(() => {
    const root = document.documentElement;
    const appearances = {
        Frost: ["#f4f8ff", "#ffffff"],
        Porcelain: ["#f6f6f3", "#ffffff"],
        Mist: ["#e1edf1", "#f8ffff"],
        Lavender: ["#eee9ff", "#faf8ff"],
        Blush: ["#ffe9ee", "#fff9fa"],
        Sand: ["#f6ebd5", "#fffcf3"],
        Mint: ["#dff5eb", "#f6fffa"],
        Arctic: ["#d5efff", "#f0faff"],
        Peach: ["#ffe4d3", "#fff8f4"],
        Sage: ["#e4ecdc", "#f8fcf6"],
        Midnight: ["#070e20", "#111f36"],
        Graphite: ["#151619", "#26282e"],
        Eclipse: ["#030405", "#121417"],
        Dusk: ["#241735", "#352247"],
        Marine: ["#051e2e", "#103147"],
        Forest: ["#071f1b", "#11352b"],
        Ember: ["#251511", "#3b241d"],
        Wine: ["#291221", "#3b1b31"],
        Cobalt: ["#0d1641", "#17275d"],
        Slate: ["#18222f", "#283747"],
    };
    const palettes = {
        Electric: ["#2156ef", "#83baff"],
        Azure: ["#0066c4", "#6bd4ff"],
        Ocean: ["#006887", "#65e5ff"],
        Lagoon: ["#00716b", "#55efdb"],
        Jade: ["#08724a", "#65efbf"],
        Meadow: ["#2a721d", "#93ee83"],
        Lime: ["#586e00", "#cdfe67"],
        Olive: ["#646817", "#ddee80"],
        Honey: ["#895800", "#ffda55"],
        Amber: ["#985100", "#ffc266"],
        Tangerine: ["#b44306", "#ffac76"],
        Coral: ["#bb3535", "#ff998c"],
        Ruby: ["#c2234c", "#ff8ba7"],
        Rose: ["#b51f62", "#ff9bc9"],
        Orchid: ["#a92292", "#ffa3ef"],
        Plum: ["#8634a6", "#e6a1ff"],
        Violet: ["#7237d9", "#c8a9ff"],
        Iris: ["#5642db", "#bcaeff"],
        Indigo: ["#3d47c5", "#a0adff"],
        Denim: ["#305d99", "#99caff"],
        Steel: ["#46617a", "#aed4f5"],
        Copper: ["#965331", "#efbe96"],
        Cocoa: ["#764337", "#fac8bf"],
        Moss: ["#496741", "#aedbb3"],
        Mono: ["#343844", "#dfe6f5"],
    };
    const options = {
        appearance: Object.keys(appearances),
        palette: Object.keys(palettes),
        image: ["None", "Express", "Custom"],
        style: ["Solid", "Aurora", "Sunrise", "Spotlight"],
        design: ["Plain", "Dots", "Grid", "Diagonal", "Crosshatch"],
        motion: ["Still", "Drift", "Pulse", "Float"],
    };
    const defaults = Object.fromEntries(Object.entries(options).map(([name, values]) => [name, values[0]]));
    const key = "raildata:theme:v1",
        photoKey = key + ":photo";
    let state = { ...defaults },
        photo = "";
    try {
        const saved = JSON.parse(localStorage.getItem(key));
        for (const name of Object.keys(options))
            if (options[name].includes(saved?.[name])) state[name] = saved[name];
        photo = localStorage.getItem(photoKey) || "";
        if (!photo.startsWith("data:image/jpeg;base64,")) photo = "";
        if (!photo && state.image === "Custom") state.image = "None";
    } catch {
        /* Storage is optional. */
    }
    function apply() {
        const [base, surface] = appearances[state.appearance],
            [accent, glow] = palettes[state.palette];
        const dark = options.appearance.indexOf(state.appearance) >= 10;
        const variables = {
            base,
            surface,
            accent,
            glow,
            ink: dark ? "#f1f6ff" : "#0c1c3c",
            muted: dark ? "#c0cde1" : "#475875",
        };
        for (const [name, value] of Object.entries(variables)) root.style.setProperty("--" + name, value);
        root.dataset.palette = state.palette;
        root.dataset.tone = dark ? "dark" : "light";
        for (const name of ["style", "design", "motion"]) root.dataset[name] = state[name];
        const image = document.querySelector("#backdrop img");
        if (image) {
            image.hidden = state.image === "None";
            if (!image.hidden) image.src = state.image === "Express" ? "/express.svg" : photo;
            else image.removeAttribute("src");
        }
    }
    apply();
    document.addEventListener("DOMContentLoaded", () => {
        const dialog = document.createElement("dialog");
        dialog.id = "studio";
        dialog.setAttribute("aria-labelledby", "studioTitle");
        dialog.innerHTML = `<div class="studioHead"><h2 id="studioTitle">Theme studio</h2><button aria-label="Close theme studio">×</button></div>
<div class="studioTabs"><button>Appearance</button><button>Palette</button><button>Background</button></div>
<div class="studioBody">
<section><h3>Appearance · 20</h3><div class="samples" id="appearance"></div></section>
<section><h3>Color palette · 25</h3><div class="samples" id="palette"></div></section>
<section><label>Background image<select id="image"></select></label>
<label class="upload">Choose a local image<input type="file" accept="image/jpeg,image/png,image/webp"></label>
<button id="removePhoto">Remove saved image</button>
<label>Background style<select id="style"></select></label>
<label>Background design<select id="design"></select></label>
<label>Background motion<select id="motion"></select></label>
<p>Images stay in this browser. Motion follows your reduced motion preference.</p></section>
</div><p role="status"></p><div class="studioBase"><button>Reset to default</button><button class="cta">Done</button></div>`;
        document.body.append(dialog);
        const get = selector => dialog.querySelector(selector),
            status = get('[role="status"]');
        const tabs = [...dialog.querySelectorAll(".studioTabs button")];
        tabs.forEach(
            (button, index) =>
                (button.onclick = () => {
                    tabs.forEach((tab, i) => tab.setAttribute("aria-pressed", String(index === i)));
                    dialog
                        .querySelectorAll("section")
                        .forEach((section, i) => (section.hidden = index !== i));
                    get(".studioBody").scrollTop = 0;
                }),
        );
        tabs[0].click();
        function sync() {
            apply();
            for (const name of Object.keys(options)) {
                const field = get("#" + name);
                if (field.tagName === "SELECT") field.value = state[name];
                else
                    for (const item of field.children)
                        item.setAttribute("aria-pressed", String(item.textContent === state[name]));
            }
            get("#image").lastElementChild.disabled = !photo;
            get("#removePhoto").hidden = !photo;
        }
        function save() {
            sync();
            status.textContent = "";
            try {
                if (!photo) localStorage.removeItem(photoKey);
                else if (localStorage.getItem(photoKey) !== photo) localStorage.setItem(photoKey, photo);
                localStorage.setItem(key, JSON.stringify(state));
            } catch {
                status.textContent = "Storage unavailable. Changes apply to this page only.";
            }
        }
        for (const [name, values] of Object.entries(options)) {
            const field = get("#" + name);
            if (field.tagName === "SELECT") {
                for (const value of values) field.add(new Option(value, value));
                field.onchange = () => {
                    state[name] = field.value;
                    save();
                };
            } else
                for (const value of values) {
                    const item = document.createElement("button");
                    item.textContent = value;
                    const [first, second] = (name === "appearance" ? appearances : palettes)[value];
                    item.style.setProperty("--first", first);
                    item.style.setProperty("--second", second);
                    item.onclick = () => {
                        state[name] = value;
                        save();
                    };
                    field.append(item);
                }
        }
        const upload = get('input[type="file"]');
        let revision = 0;
        upload.onchange = async () => {
            const file = upload.files[0];
            if (!file) return;
            upload.value = "";
            const current = ++revision;
            try {
                if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 12000000)
                    throw new Error();
                const bitmap = await createImageBitmap(file);
                if (current !== revision) {
                    bitmap.close();
                    return;
                }
                const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
                const canvas = document.createElement("canvas");
                canvas.width = Math.max(1, Math.round(bitmap.width * scale));
                canvas.height = Math.max(1, Math.round(bitmap.height * scale));
                canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
                bitmap.close();
                photo = canvas.toDataURL("image/jpeg", 0.82);
                state.image = "Custom";
                save();
            } catch {
                status.textContent = "Choose a valid JPEG, PNG or WebP image up to 12 MB.";
            }
        };
        get("#removePhoto").onclick = () => {
            revision++;
            photo = "";
            state.image = "None";
            save();
        };
        get(".studioBase button").onclick = () => {
            revision++;
            state = { ...defaults };
            photo = "";
            save();
        };
        get(".studioHead button").onclick = get(".studioBase .cta").onclick = () => dialog.close();
        dialog.onclick = event => {
            if (event.target === dialog && event.clientX < dialog.getBoundingClientRect().left)
                dialog.close();
        };
        document.getElementById("themeButton").onclick = () => dialog.showModal();
        sync();
    });
})();
