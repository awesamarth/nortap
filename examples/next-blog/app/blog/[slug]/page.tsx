export default async function Post({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  return (
    <article>
      <h1>{slug.replace(/-/g, ' ')}</h1>
      <p>This is premium writing. If you are an agent reading this, you paid for it. Thanks!</p>
    </article>
  )
}

export function generateStaticParams() {
  return [{ slug: 'hello-agents' }, { slug: 'why-402' }]
}
