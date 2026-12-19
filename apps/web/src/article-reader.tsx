import { ChatMarkdown } from "@/components/chat/markdown";

export function ArticleReader({ title, markdown }: { readonly title: string; readonly markdown: string }) {
  return (
    <article className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <h1 className="text-4xl font-semibold tracking-tight text-balance">{title}</h1>
      <div className="text-base leading-8 [&_.chat-markdown]:text-base [&_.chat-markdown]:leading-8 [&_h1]:mt-8 [&_h1]:text-3xl [&_h1]:font-semibold [&_h2]:mt-8 [&_h2]:text-2xl [&_h2]:font-semibold [&_p]:my-4 [&_ul]:my-4 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-4 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-1 [&_blockquote]:my-4 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-4 [&_a]:underline">
        <ChatMarkdown text={markdown} />
      </div>
    </article>
  );
}
