import type { ModuleDef } from '@studio/kernel';
import { calendarModule } from './calendar.ts';
import { chaptersModule } from './chapters.ts';
import { endingsModule } from './endings.ts';
import { exclusiveModule } from './exclusive.ts';
import { poolModule } from './pool.ts';
import { relationsModule } from './relations.ts';
import { rewindModule } from './rewind.ts';
import { statsModule } from './stats.ts';

export { CHAPTERS, chaptersModule, type ChaptersService } from './chapters.ts';
export { calendarModule, type Activity, type ActivityView, type CalendarService } from './calendar.ts';
export { endingsModule, type EndingsService, type FinaleState } from './endings.ts';
export { exclusiveModule, type ExclusiveService } from './exclusive.ts';
export { poolModule, type PoolService } from './pool.ts';
export { REWIND, rewindModule, type RewindBack, type RewindConfig, type RewindService } from './rewind.ts';
export { relationsModule, type RelationsService } from './relations.ts';
export { statsModule } from './stats.ts';

/** 框架自带的玩法模块 */
export const standardModules: readonly ModuleDef[] = [
  statsModule,
  relationsModule,
  exclusiveModule,
  calendarModule,
  poolModule,
  endingsModule,
  chaptersModule,
  rewindModule,
];
