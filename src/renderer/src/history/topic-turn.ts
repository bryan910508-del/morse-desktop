// Going to a message of another topic turns the chat to that topic, and the list is drawn again and again until it has turned: the change is asked for once while it is
// on its way. One that failed gives the place up, unless the person has gone on to another message.
export class TopicTurn {
  private going: { id: string } | null = null
  ask(id: string, change: () => Promise<unknown>, failed: (reason: unknown) => void): void {
    if (this.going?.id === id) return
    const mine = this.going = { id }, over = (): boolean => { const still = this.going === mine; if (still) this.going = null; return still }
    change().then(over, reason => { if (over()) failed(reason) })
  }
}
