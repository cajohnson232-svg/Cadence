// An address that matches no page (a mistyped link, or something deleted since the link was made).
import Link from "@/components/glink";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-xl px-6 py-16">
      <h1 className="text-xl font-semibold tracking-tight">That page does not exist</h1>
      <p className="mt-2 text-sm text-muted">The link may be mistyped, or what it pointed to may have been removed.</p>
      <Link href="/" className="mt-4 inline-block text-sm text-brand hover:underline">Go to the start page</Link>
    </div>
  );
}
