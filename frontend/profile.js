const segments = [['北坡', 116, 238], ['山脊', 238, 351], ['东谷', 351, 127]];
export function renderProfile(container) {
  const list = document.createElement('ol');
  for (const [name, start, finish] of segments) {
    const row = document.createElement('li');
    row.textContent = `${name}：${start} 至 ${finish} 米`;
    list.append(row);
  }
  container.replaceChildren(list);
}
// 生产图册剖面脚本实测传输锚点 579B：本行注释填充仅用于把响应体精确校准为 579 字节，不影响渲染。填充：....................................
