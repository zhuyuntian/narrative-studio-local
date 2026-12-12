/** 总览中的人物资料卡：使用角色现有的简介和立绘，不另存一份资料。 */
import { ArrowUpRight, BookOpen, Images } from 'lucide-react';
import { asRecord, asText } from '@studio/kernel';
import { Badge } from '@studio/ui/components/badge';
import { Card, CardContent, CardFooter } from '@studio/ui/components/card';
import { flowRefs, type CharacterRef } from '../model/project.ts';
import { characterRole, characterRoleLabel, characterWeight, sortCharacters } from '../model/character-order.ts';
import { charactersHref } from '../route.ts';
import { useProject } from './context.ts';
import { useMediaLookup } from './media.ts';
import { CharacterPortrait } from './CharacterPortrait.tsx';

export function CharacterCards({ characters }: { characters: CharacterRef[] }) {
  const { dir, values } = useProject();
  const media = useMediaLookup(dir, values);
  const flows = flowRefs(values);
  return (
    <div
      aria-label="人物资料列表"
      className="flex flex-col gap-4"
      style={{ fontFamily: "'Segoe UI', 'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', sans-serif" }}
    >
      {sortCharacters(characters).map((character) => {
        const { id, value } = character;
        const name = asText(value.name) || id;
        const profile = asText(value.profile).trim();
        const portraits = asRecord(value.portraits);
        const portraitIds = [
          ...new Set(
            [
              asText(portraits.default),
              ...Object.values(asRecord(portraits.map)).flatMap((outfit) =>
                Object.values(asRecord(outfit)).map(asText),
              ),
            ].filter(Boolean),
          ),
        ];
        const photos = portraitIds.map((asset) => media(asset));
        const photo = photos.find((item) => item.url && ['portrait', 'image', 'bg'].includes(item.type)) ?? photos[0];
        const owned = flows.filter((flow) => flow.flow.owner === id).length;
        return (
          <Card
            key={character.path}
            className="@container group grid min-h-56 grid-cols-[auto_minmax(0,1fr)] gap-0 py-0 transition-shadow hover:shadow-lg hover:ring-2 hover:ring-primary/40"
          >
            <CharacterPortrait
              key={photo?.url ?? 'empty'}
              name={name}
              url={photo?.url ?? null}
              note={photo?.note ?? ''}
              hasPortrait={portraitIds.length > 0}
              storageKey={`studio.character.portrait.${dir}.${id}`}
            />
            <a
              href={charactersHref(dir, id)}
              aria-label={`查看${name}的角色资料`}
              className="flex min-w-0 flex-col no-underline outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <CardContent className="flex flex-1 flex-col gap-3 p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <h2
                        className="max-w-full truncate text-xl font-semibold tracking-tight text-foreground"
                        title={name}
                      >
                        {name}
                      </h2>
                      <Badge
                        variant={
                          characterRole(value) === 'protagonist'
                            ? 'default'
                            : characterRole(value) === 'supporting'
                              ? 'secondary'
                              : 'outline'
                        }
                      >
                        {characterRoleLabel(value)}
                      </Badge>
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span className="shrink-0">标识</span>
                      <span className="min-w-0 truncate font-mono" title={id}>
                        {id}
                      </span>
                    </div>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-muted/70 px-2 py-1 text-[11px] text-muted-foreground">
                    权重 <span className="font-medium tabular-nums text-foreground">{characterWeight(value)}</span>
                  </span>
                </div>
                <p className="line-clamp-4 whitespace-pre-line text-sm leading-6 text-muted-foreground sm:line-clamp-3">
                  {profile || '还没有人物简介，点击补充角色设定。'}
                </p>
              </CardContent>
              <CardFooter className="mx-4 mt-auto flex-wrap justify-between gap-x-4 gap-y-2 rounded-none bg-transparent px-0 py-3 text-[11px] text-muted-foreground sm:mx-5">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <span className="inline-flex items-center gap-1.5" title="归属于这个角色的剧情图">
                    <BookOpen className="size-3.5" aria-hidden="true" />
                    {owned} 个剧情
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Images className="size-3.5" aria-hidden="true" />
                    {portraitIds.length} 张立绘
                  </span>
                </div>
                <span className="ms-auto inline-flex items-center gap-1 whitespace-nowrap font-medium text-primary">
                  查看资料
                  <ArrowUpRight
                    className="size-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </span>
              </CardFooter>
            </a>
          </Card>
        );
      })}
    </div>
  );
}
