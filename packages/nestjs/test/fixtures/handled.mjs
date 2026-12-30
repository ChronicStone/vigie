/** How many errors of its methods an app leaves to nobody, with Vigie around them. */
import { VigieJob } from '@vigiejs/nestjs'

const closed = async () => {
  throw new Error('closed')
}
class Jobs {
  async forgotten() {
    await closed()
  }
  handled() {
    const answer = closed()
    answer.catch(() => {})
    return answer
  }
}
for (const name of ['forgotten', 'handled']) Object.defineProperty(Jobs.prototype, name, VigieJob(`jobs.${name}`)(Jobs.prototype, name, Object.getOwnPropertyDescriptor(Jobs.prototype, name)))

let unheard = 0
process.on('unhandledRejection', () => unheard++)
const said = {}
for (const name of ['forgotten', 'handled']) {
  unheard = 0
  void new Jobs()[name]()
  await new Promise((resolve) => setTimeout(resolve, 5))
  said[name] = unheard
}
console.log(JSON.stringify(said))
