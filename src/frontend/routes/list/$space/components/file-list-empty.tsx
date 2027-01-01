import { PrecisionCrosshairs } from "@/components/storkitty-mark";
import { useFileUploadDialog } from "@/hooks/use-task";
import { FolderOpen, Upload } from "lucide-react";

export function FileListEmpty() {
  const { openFileDialog } = useFileUploadDialog();

  return (
    <div className="flex flex-1 flex-col items-center justify-center py-14 px-4">
      <div className="relative flex w-full max-w-sm flex-col items-center border border-border bg-card/60 px-8 py-10 text-center">
        <PrecisionCrosshairs subtle />
        <div
          className="mb-4 flex h-12 w-12 items-center justify-center rounded-[7px]"
          style={{
            backgroundColor: "var(--sk-teal-soft)",
            border: "1px solid var(--sk-teal-border)",
            color: "var(--sk-teal)",
          }}
        >
          <FolderOpen className="h-5 w-5" />
        </div>
        <h3 className="text-base font-semibold tracking-tight text-foreground">
          当前目录为空
        </h3>
        <p className="mt-1.5 text-[13px] text-muted-foreground">
          拖入文件或文件夹到此处，或点击下方按钮上传
        </p>
        <button
          type="button"
          onClick={openFileDialog}
          className="sk-btn-ink mt-5 inline-flex h-9 items-center justify-center gap-2 rounded-[6px] px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 active:scale-[0.99]"
        >
          <Upload className="h-4 w-4" />
          <span>上传文件</span>
        </button>
      </div>
    </div>
  );
}
