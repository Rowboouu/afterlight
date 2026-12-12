import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matchesYouTubePlaylist, youtubeEpisodeNumber, youtubeSplitEpisodeNumber, youtubeSplitSeason } from '../src/server/providers/youtube-matching.ts'

test('playlist matching is exact after punctuation and Unicode normalization', () => {
  assert.equal(matchesYouTubePlaylist('Sasaki and Peeps S2 – Muse Philippines', ['Sasaki and Peeps S2']), true)
  assert.equal(matchesYouTubePlaylist('ISLAND - Ani-One Philippines', ['Island']), true)
  assert.equal(matchesYouTubePlaylist('Spy×Family', ['Spy x Family']), true)
  assert.equal(matchesYouTubePlaylist('Show Season 2', ['Show Season 1']), false)
  assert.equal(matchesYouTubePlaylist('Show S2 - Ani-One Asia', ['Show Season 2']), true)
  assert.equal(matchesYouTubePlaylist('Show Part 2', ['Show Part 1']), false)
  assert.equal(matchesYouTubePlaylist('The Show Extra', ['The Show']), false)
})

test('episode parser accepts explicit positive episode numbers', () => {
  assert.equal(youtubeEpisodeNumber('Anime Episode 01'), 1)
  assert.equal(youtubeEpisodeNumber('Anime Episode #1'), 1)
  assert.equal(youtubeEpisodeNumber('Anime EP01'), 1)
  assert.equal(youtubeEpisodeNumber('Anime EP. 12'), 12)
  assert.equal(youtubeEpisodeNumber('《MAO摩緒》#4 (繁中字幕 | 日語原聲)【Ani-One Asia】'), 4)
})

test('episode parser rejects uncertain or non-episode titles', () => {
  assert.equal(youtubeEpisodeNumber('Anime S02E01'), undefined)
  assert.equal(youtubeEpisodeNumber('Anime Episodes 01-02'), undefined)
  assert.equal(youtubeEpisodeNumber('Anime Episode 0'), undefined)
  assert.equal(youtubeEpisodeNumber('Anime Episode 1 Trailer'), undefined)
  assert.equal(youtubeEpisodeNumber('Anime Episode 1-2'), undefined)
  assert.equal(youtubeEpisodeNumber('Anime Episode 1.5'), undefined)
  assert.equal(youtubeEpisodeNumber('Anime #1 / #2'), undefined)
  assert.equal(youtubeEpisodeNumber('《MAO摩緒》#1 預告'), undefined)
  assert.equal(youtubeEpisodeNumber('Anime Episode 1 Episode 2'), undefined)
})

test('split seasons use a verified preceding part and explicit publisher season numbers', () => {
  const installment = { titles: ['Attack on Titan Season 3 Part 2'], episodes: 10 }
  const preceding = { titles: ['Attack on Titan Season 3'], episodes: 12 }
  const split = youtubeSplitSeason(installment, [preceding])
  assert.ok(split)
  assert.deepEqual(split.playlistAliases, ['attack on titan', 'attack on titan season 3'])
  assert.equal(youtubeSplitEpisodeNumber('Attack on Titan - Episode 50 (S3E13) [English Sub]', split), 1)
  assert.equal(youtubeSplitEpisodeNumber('Attack on Titan - Episode 59 (S3E22) [English Sub]', split), 10)
  assert.equal(youtubeSplitEpisodeNumber('Attack on Titan - Episode 49 (S3E12)', split), undefined)
  assert.equal(youtubeSplitEpisodeNumber('Attack on Titan - Episode 60 (S4E13)', split), undefined)
  assert.equal(youtubeSplitEpisodeNumber('Attack on Titan - Episode 60 (S3E23)', split), undefined)
  assert.equal(youtubeSplitEpisodeNumber('Another Series - Episode 50 (S3E13)', split), undefined)
  assert.equal(youtubeSplitEpisodeNumber('Attack on Titan - Episode 50', split), undefined)
  assert.equal(youtubeSplitSeason(installment, []), undefined)
  assert.equal(youtubeSplitSeason(installment, [preceding, preceding]), undefined)
})
