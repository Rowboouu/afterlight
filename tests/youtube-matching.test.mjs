import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matchesYouTubePlaylist, youtubeEpisodeNumber } from '../src/server/providers/youtube-matching.ts'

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
