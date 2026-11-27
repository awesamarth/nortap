import Link from 'next/link'

export default function Home() {
  return (
    <main>
      <h1>A blog that AI agents pay to read</h1>
      <p>Humans read for free. Agents get an HTTP 402 and pay per page with MPP or x402.</p>
      <ul>
        <li><Link href="/blog/hello-agents">Hello, agents</Link></li>
        <li><Link href="/blog/why-402">Why 402?</Link></li>
      </ul>
    </main>
  )
}
