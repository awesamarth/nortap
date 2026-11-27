import { nortap } from 'nortap/next'
import { nortapConfig } from './nortap.config'

export default nortap(nortapConfig)

export const config = {
  // Skip Next.js internals and static assets.
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
