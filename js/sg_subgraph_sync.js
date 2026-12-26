// Shanggu —— 修复「PrimitiveNode 连到子图控件输入，外部参数不生效」（sg_subgraph_sync.js）
//
// 现象：外层 PrimitiveNode（如「Randomize Aspect Ratio」=9:16、「megapixels」=1.5）用连线接到
//       子图实例的控件型输入（aspect / aspect_ratio / megapixels），界面显示已连上，但点击运行时
//       子图内部节点仍按自己旧的 widget 值（16:9 / 1）执行，外层参数完全不起作用。
//
// 根因（ComfyUI 前端 1.62.x）：PrimitiveNode 是 isVirtualNode=true 的虚拟节点，它的值靠
//       applyToGraph() 在序列化前写进目标 widget。目标是「子图控件型输入」时，只会写到子图外层
//       的 host widget，不会递归写进子图内部节点；而 ExecutableNodeDTO.resolveOutput() 对虚拟节点
//       不返回值，于是子图内部输入解析失败，回落到内部节点自己的旧 widget 值。
//       换成核心 ResolutionSelector 作为内部节点同样失效；与节点定义、连线格式均无关。
//
// 修复：在每次 graphToPrompt（点击运行）之前，把顶层 PrimitiveNode 的当前值沿着
//       「顶层连线 → 子图输入 → 子图内部连线」传播到内部 widget，使实际执行值与外层一致。
//       不改动连线、不改动工作流文件、不需要重启后端；刷新页面即生效。
//
// 关闭：localStorage.setItem("sg_subgraph_sync", "off") 后刷新页面
import { app } from "/scripts/app.js";

const OFF_KEY = "sg_subgraph_sync";

function nodeById(graph, id) {
  return graph.getNodeById(id) || graph.getNodeById(String(id)) || graph.getNodeById(Number(id));
}

function syncPrimitiveToSubgraphs(graph) {
  if (!graph || !graph.links || typeof graph.links.values !== "function") return 0;
  const topLinks = [...graph.links.values()];
  const primitives = (graph._nodes || []).filter(
    (n) => n.type === "PrimitiveNode" && n.widgets && n.widgets.length
  );
  if (!primitives.length) return 0;

  let changed = 0;
  for (const p of primitives) {
    const value = p.widgets[0].value;
    for (const link of topLinks) {
      if (String(link.origin_id) !== String(p.id)) continue;
      const host = nodeById(graph, link.target_id);
      const sub = host && host.subgraph;
      if (!sub) continue;

      const hostInput = host.inputs && host.inputs[link.target_slot];
      const subInput =
        (hostInput && hostInput._subgraphSlot) ||
        (sub.inputs && sub.inputs[link.target_slot]);
      if (!subInput || !subInput.linkIds) continue;

      for (const innerLinkId of subInput.linkIds) {
        const innerLink = sub.getLink && sub.getLink(innerLinkId);
        if (!innerLink) continue;
        const innerNode = nodeById(sub, innerLink.target_id);
        const slot = innerNode && innerNode.inputs && innerNode.inputs[innerLink.target_slot];
        const widgetName = slot && slot.widget && slot.widget.name;
        if (!widgetName || !innerNode.widgets) continue;
        for (const widget of innerNode.widgets) {
          if (widget.name === widgetName && widget.value !== value) {
            widget.value = value;
            changed += 1;
          }
        }
      }
    }
  }
  return changed;
}

app.registerExtension({
  name: "Shanggu.SubgraphPrimitiveSync",
  async setup() {
    try {
      if (localStorage.getItem(OFF_KEY) === "off") return;
    } catch (e) {
      /* ignore */
    }
    const original = app.graphToPrompt;
    if (typeof original !== "function") return;
    app.graphToPrompt = async function graphToPromptWithSubgraphSync(...args) {
      try {
        syncPrimitiveToSubgraphs(args[0] || this.rootGraph);
      } catch (e) {
        console.warn("[Shanggu.SubgraphSync] 同步失败", e);
      }
      return original.apply(this, args);
    };
    console.info("[Shanggu] 子图外部参数同步已启用（关闭：localStorage.setItem('sg_subgraph_sync','off')）");
  },
});
