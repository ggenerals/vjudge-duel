import { bankTagCatalog } from "./problemPicker";

export function mountTagPicker(host: HTMLElement, difficulty: number | undefined, initial: string[], change: (tags: string[]) => void) {
  const search = host.querySelector<HTMLInputElement>("#tp-search")!;
  const cloud = host.querySelector<HTMLElement>("#tp-cloud")!;
  const hint = host.querySelector<HTMLElement>("#tp-hint")!;
  const selected = new Set(initial);
  let catalog: Awaited<ReturnType<typeof bankTagCatalog>> | undefined;

  function paint() {
    if (!catalog) return;
    const query = search.value.trim().toLowerCase();
    const list = catalog.filter(item => item.tag.toLowerCase().includes(query));
    cloud.replaceChildren(...list.map(({ tag, count }) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tp-tag";
      const quantity = document.createElement("em");
      quantity.textContent = String(count);
      button.textContent = tag;
      button.appendChild(quantity);
      const mark = () => {
        button.classList.toggle("active", selected.has(tag));
        button.setAttribute("aria-pressed", String(selected.has(tag)));
      };
      mark();
      button.onclick = () => {
        if (selected.has(tag)) selected.delete(tag);
        else selected.add(tag);
        change([...selected]);
        mark();
        describe(list.length);
      };
      return button;
    }));
    describe(list.length);
  }

  function describe(count: number) {
    const label = count ? `${count} 个标签` : search.value.trim() ? "没有匹配的标签" : "该难度没有可用标签";
    hint.textContent = `${label}，已选 ${selected.size} 个`;
  }
  search.addEventListener("input", paint);
  void bankTagCatalog(difficulty).then(items => { catalog = items; paint(); })
    .catch(() => { hint.textContent = "标签加载失败，请重新打开选择器重试"; });
}
