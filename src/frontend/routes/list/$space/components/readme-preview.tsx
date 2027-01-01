import { getFileContent } from "@/api/file/content";
import type { FileInfo } from "@/api/file/list";
import { MarkdownPreview } from "@/components/markdownPreview";
import { PrecisionCrosshairs } from "@/components/storkitty-mark";
import { Button } from "@/components/ui/button";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, SquarePen } from "lucide-react";

export function ReadmePreview({
  file,
  path,
  onEdit,
}: {
  file: FileInfo;
  path: string;
  onEdit: () => void;
}) {
  const filePath = `${path}/${file.name}`;
  const { data } = useQuery({
    queryKey: ["readme-content", filePath.toUpperCase()],
    queryFn: () => getFileContent(filePath),
  });
  if (!data) return null;
  return (
    <div className="relative border border-border bg-card">
      <PrecisionCrosshairs subtle />
      <div className="flex items-center justify-between border-b border-border bg-muted/35 px-4 py-2">
        <div className="flex items-center gap-2 text-muted-foreground">
          <BookOpen className="size-3.5" />
          <div className="font-mono text-xs font-medium text-foreground">
            {file.name}
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 rounded-[6px]"
          onClick={onEdit}
          aria-label="编辑 README"
        >
          <SquarePen className="size-3.5" />
        </Button>
      </div>
      <MarkdownPreview source={data} />
    </div>
  );
}
