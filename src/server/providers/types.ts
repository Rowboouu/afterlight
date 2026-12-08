import type { Item, Source } from '@/lib/contracts';

export interface VideoProvider {
  id: string
  label: string
  match(anime: Pick<Item, "id">): boolean
  episodes(anime: Pick<Item, "id">, options?: { waitForRefresh?: boolean }): number[] | Promise<number[]>
  resolve(anime: Pick<Item, "id">, episode: number): Promise<Source[]>
  healthy(): boolean
}
