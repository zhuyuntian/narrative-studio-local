/** 条件输入：直接写表达式，语法错误马上提示；可从列表插入变量和函数 */
import { useRef } from 'react';
import { parseExpr } from '@studio/kernel';
import { Input } from '@studio/ui/components/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
} from '@studio/ui/components/select';
import { useProject } from '../context.ts';

const FUNCTIONS = [
  { text: "flag('名字')", label: "flag('名字')：开关是否打开" },
  { text: "seen('剧情图id')", label: "seen('剧情图id')：看过某张剧情图" },
  { text: 'chance(50)', label: 'chance(50)：按百分比概率成立' },
];
const OPERATORS = ['>=', '<=', '==', '!=', '&&', '||', '!'];

function syntaxError(src: string): string | null {
  if (!src.trim()) return null;
  try {
    parseExpr(src);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

export function ConditionInput({ value, onChange }: { value: string; flowId: string; onChange(v: string): void }) {
  const { summary } = useProject();
  const input = useRef<HTMLInputElement>(null);
  const error = syntaxError(value);

  const insert = (text: string) => {
    const el = input.current;
    const at = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? at;
    const before = value.slice(0, at);
    const pad = before && !before.endsWith(' ') ? ' ' : '';
    const next = `${before}${pad}${text}${value.slice(end)}`;
    onChange(next);
    requestAnimationFrame(() => {
      el?.focus();
      const pos = before.length + pad.length + text.length;
      el?.setSelectionRange(pos, pos);
    });
  };

  const groups = [
    { label: '数值', items: summary?.variables ?? [] },
    { label: '全局', items: summary?.globals ?? [] },
  ].filter((g) => g.items.length);

  return (
    <div className="flex flex-col gap-1">
      <div className="flex gap-1.5">
        <Input
          ref={input}
          className="font-mono text-xs md:text-xs"
          aria-invalid={!!error}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="如：lin.affection >= 50 && flag('met')"
          spellCheck={false}
        />
        {/* 当作菜单用：选中一项就插入到光标处，下拉框本身不保留选择 */}
        <Select value={null} onValueChange={(v) => v && insert(v)}>
          <SelectTrigger className="shrink-0" title="插入变量或函数">
            插入
          </SelectTrigger>
          <SelectContent align="end" alignItemWithTrigger={false} className="min-w-56" finalFocus={input}>
            {groups.map((g) => (
              <SelectGroup key={g.label}>
                <SelectLabel>{g.label}</SelectLabel>
                {g.items.map((v) => (
                  <SelectItem key={v} value={v} className="font-mono text-xs">
                    {v}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
            <SelectGroup>
              <SelectLabel>函数</SelectLabel>
              {FUNCTIONS.map((f) => (
                <SelectItem key={f.text} value={f.text}>
                  {f.label}
                </SelectItem>
              ))}
            </SelectGroup>
            <SelectGroup>
              <SelectLabel>运算</SelectLabel>
              {OPERATORS.map((o) => (
                <SelectItem key={o} value={o} className="font-mono">
                  {o}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      {error && <span className="text-xs text-destructive">写法有误：{error}</span>}
    </div>
  );
}
