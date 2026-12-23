import { getHomeNewlyAiredEpisodes } from "@/server/newly-aired"
import { NewlyAiredFeed } from "./newly-aired-feed"

export async function NewlyAiredEpisodes() {
  const result = await getHomeNewlyAiredEpisodes()
  return <NewlyAiredFeed initialResult={result} />
}
