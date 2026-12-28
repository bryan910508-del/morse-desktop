// Carried from the line after March (tests of 52f2f0c5).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-77 E2: an event message in an inquiry room showed its title alone — eventDate was never read. iOS shows «📅 title date»
// (MorseInquiryMessageMapper.swift:34-36; written text "" with eventTitle/eventDate, ChannelInquiryChatView.swift:3159-3190).
// Desktop shows it as its chats show an event (#963 eventShown: the date with its year, in this app's zone and language).
test('G77-E2 an inquiry event shows its date', () => {
  const source = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  assert.match(source, /kind === 'event' \? \(\(title: string, start: number \| null\) => title && start !== null \? eventShown\(\{ title, at: start \}\) : title \|\| tr\('일정'\)\)\(stringField\(f, 'eventTitle', 512\), time\(f, 'eventDate'\)\)/)
  assert.match(source, /import \{ eventShown, [^}]+\} from '\.\.\/\.\.\/shared\/event-date'/)
})
