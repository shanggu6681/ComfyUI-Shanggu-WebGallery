import { app } from "../../scripts/app.js";

// Размер ноды задаёт пользователь (вырезано из Audio Studio neron_common.js).
function makeUserSized(node, domWidget, root, opts) {
    const minH = opts.minH || 120;
    const autoH = opts.autoH;
    const margin = opts.margin ?? 14;
    node.properties = node.properties || {};
    const manual = () => node.properties.neron_manual_size === true;
    const curH = () => {
        if (!manual()) return autoH();
        const h = Number(node.properties.neron_panel_h);
        const v = h > 0 ? Math.max(minH, h) : autoH();
        return opts.grow ? Math.max(v, autoH()) : v;
    };
    const o = domWidget.options || (domWidget.options = {});
    o.getMinHeight = () => (manual() ? minH : curH());
    o.getHeight = () => curH();
    o.getMaxHeight = () => curH();
    domWidget.computeSize = (width) => [width, manual() && app.canvas?.resizing_node === node ? minH : curH()];
    let fitting = false;
    const apply = () => {
        root.style.height = curH() + "px";
        if (opts.onLayout) { try { opts.onLayout(curH()); } catch (e) { /* ок */ } }
    };
    let tries = 0;
    const fit = () => {
        apply();
        const top = domWidget.last_y;
        if (top == null && tries++ < 30) { setTimeout(fit, 100); return; }
        if (fitting || top == null || !node.size) return;
        tries = 0;
        const need = Math.round(top + curH() + margin);
        if (manual() ? node.size[1] < need : Math.abs(node.size[1] - need) > 2) {
            fitting = true;
            node.setSize([node.size[0], need]);
            fitting = false;
        }
        if (typeof node.setDirtyCanvas === "function") node.setDirtyCanvas(true, true);
    };
    const onResize0 = node.onResize;
    node.onResize = function () {
        const r = onResize0 ? onResize0.apply(this, arguments) : undefined;
        if (!fitting && app.canvas?.resizing_node === node) {
            node.properties.neron_manual_size = true;
            const top = domWidget.last_y;
            if (top != null) node.properties.neron_panel_h = Math.max(minH, Math.round(node.size[1] - top - margin));
            requestAnimationFrame(apply);
        } else if (!fitting && !manual()) {
            requestAnimationFrame(fit);
        } else {
            requestAnimationFrame(apply);
        }
        return r;
    };
    const menu0 = node.getExtraMenuOptions;
    node.getExtraMenuOptions = function (canvas, options) {
        const r = menu0 ? menu0.apply(this, arguments) : undefined;
        if (manual() && Array.isArray(options)) {
            options.push(null, {
                content: "↕ Авто-размер / Auto size",
                callback: () => { node.properties.neron_manual_size = false; fit(); },
            });
        }
        return r;
    };
    root.style.overflow = "auto";
    apply();
    setTimeout(fit, 60);
    return { curH, manual, fit, apply };
}

export { makeUserSized };
