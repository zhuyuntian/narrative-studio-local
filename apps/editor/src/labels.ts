const modules: Record<string, string> = {
  stats: '角色数值',
  relations: '关系阶段',
  exclusive: '唯一恋人',
  calendar: '日历与日程',
  pool: '事件池调度',
  endings: '多结局结算',
  chapters: '章节',
  rewind: '回溯',
};

const kinds: Record<string, string> = {
  chapter: '章节',
  part: '片段',
  ending: '结局场景',
  main: '主线事件',
  confession: '告白事件',
};

export const moduleName = (id: string) => modules[id] ?? id;
export const kindName = (id: string) => kinds[id] ?? id;
