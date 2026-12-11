import { getFileContent, saveFileContent } from "@/api/file/content";
import { FileType } from "@/api/file/list";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { FileIcon } from "@/routes/list/$space/components/file-icon";
import type { OnMount } from "@monaco-editor/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Blocks,
  Copy,
  Loader2,
  Maximize,
  Minimize,
  Save,
  X,
} from "lucide-react";
import { useTheme } from "next-themes";
import { lazy, Suspense, useRef, useState } from "react";
import { useHotkeys } from "react-hotkeys-hook";
import { toast } from "sonner";
import { DIALOG_CONTENT_CLASSNAME } from "../constant";
import { writeTextIntoClipboard } from "../../utils/writeTextIntoClipboard";
import type { FileEditDialogProps } from "./type";

const Editor = lazy(() => import("@monaco-editor/react"));

export function TextFileEditDialog(props: FileEditDialogProps) {
  const { path, fileName, isOpen, onCancel, onFinish } = props;
  const filePath = `${path}/${fileName}`;
  const fileExtension = fileName.split(".").pop() || "txt";
  const editorRef = useRef<Parameters<OnMount>[0]>(null);
  const hasSaved = useRef(false);
  const savedContent = useRef("");
  const saving = useRef(false);
  const [dirty, setDirty] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const { resolvedTheme } = useTheme();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["file-content", filePath],
    queryFn: () => getFileContent(filePath),
    enabled: isOpen,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

  const { mutate: saveContent, isPending: isSaving } = useMutation({
    mutationFn: async (content: string) => {
      await saveFileContent(filePath, content);
    },
    onSuccess: (_, content) => {
      hasSaved.current = true;
      savedContent.current = content;
      setDirty(editorRef.current?.getValue() !== content);
      toast.success("保存成功");
    },
    onError: () => toast.error("保存失败"),
    onSettled: () => {
      saving.current = false;
    },
  });

  const handleSave = () => {
    const editor = editorRef.current;
    if (!editor || saving.current) return;
    saving.current = true;
    saveContent(editor.getValue());
  };

  const handleCopy = async () => {
    const editor = editorRef.current;
    if (!editor) return;
    try {
      const copied = await writeTextIntoClipboard(editor.getValue());
      if (!copied) {
        toast.error("复制失败");
        return;
      }
      toast.success("内容已复制到剪贴板");
    } catch {
      toast.error("复制失败");
    }
  };

  const handleFormat = () => {
    editorRef.current?.getAction("editor.action.formatDocument")?.run();
  };

  const handleClose = () => {
    if (saving.current) return;
    if (dirty && !window.confirm("放弃未保存的更改？")) return;
    if (hasSaved.current) onFinish();
    else onCancel();
  };

  useHotkeys("mod+s", handleSave, { enabled: isOpen, preventDefault: true });

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className={cn(
          DIALOG_CONTENT_CLASSNAME,
          "sm:max-w-[90vw] sm:w-[90vw] sm:h-[90vh] w-full max-w-full h-full sm:rounded-lg rounded-none flex flex-col p-0 gap-0 overflow-hidden",
          isMaximized &&
            "sm:max-w-full sm:w-full sm:h-full w-full max-w-full h-full rounded-none flex flex-col p-0 gap-0 overflow-hidden shadow-none border-none sm:rounded-none",
        )}
      >
        <DialogHeader className="p-4 border-b shrink-0 flex flex-row items-center justify-between">
          <DialogTitle className="flex items-center gap-2">
            <FileIcon fileInfo={{ name: fileName, fileType: FileType.File }} />
            {fileName}
            {dirty && <span title="有未保存的更改">●</span>}
            {isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
          </DialogTitle>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 rounded-full outline-none focus-visible:ring-0 focus-visible:ring-offset-0"
              onClick={() => setIsMaximized(!isMaximized)}
            >
              {isMaximized ? <Minimize /> : <Maximize />}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 rounded-full outline-none focus-visible:ring-0 focus-visible:ring-offset-0"
              onClick={handleFormat}
            >
              <Blocks />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 rounded-full outline-none focus-visible:ring-0 focus-visible:ring-offset-0"
              disabled={isLoading || !!error}
              aria-label="复制编辑器内容"
              onClick={handleCopy}
            >
              <Copy />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 rounded-full outline-none focus-visible:ring-0 focus-visible:ring-offset-0"
              aria-label="保存"
              onClick={handleSave}
              disabled={isSaving || isLoading || !!error}
            >
              <Save />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 rounded-full outline-none focus-visible:ring-0 focus-visible:ring-offset-0"
              aria-label="关闭编辑器"
              onClick={handleClose}
            >
              <X />
            </Button>
          </div>
        </DialogHeader>

        <div className="flex-1 min-h-0 relative">
          {isLoading ? (
            <div className="absolute inset-0 flex items-center justify-center">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : error ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4">
              <div className="h-16 w-16 rounded-full bg-destructive/10 flex items-center justify-center">
                <X className="h-8 w-8 text-destructive" />
              </div>
              <div className="text-center space-y-2">
                <h3 className="font-semibold text-lg">无法加载文件内容</h3>
                <p className="text-muted-foreground max-w-sm text-sm break-all">
                  {error.message || "发生未知错误，请稍后重试"}
                </p>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" onClick={onCancel}>
                  关闭
                </Button>
                <Button onClick={() => refetch()}>重试</Button>
              </div>
            </div>
          ) : (
            <Suspense
              fallback={
                <div className="absolute inset-0 flex items-center justify-center">
                  <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                </div>
              }
            >
              <Editor
                height="100%"
                defaultLanguage={getLanguage(fileExtension)}
                defaultValue={data}
                theme={resolvedTheme === "dark" ? "vs-dark" : "vs"}
                options={{
                  minimap: { enabled: false },
                  fontSize: 14,
                  wordWrap: "on",
                  padding: { top: 16, bottom: 16 },
                }}
                onMount={(editor) => {
                  editor.onKeyDown((event) => {
                    if (
                      event.keyCode === 49 &&
                      (event.metaKey || event.ctrlKey)
                    ) {
                      event.preventDefault();
                      handleSave();
                    }
                  });
                  editorRef.current = editor;
                  savedContent.current = editor.getValue();
                }}
                onChange={(content) =>
                  setDirty((content ?? "") !== savedContent.current)
                }
              />
            </Suspense>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

const getLanguage = (ext: string) => {
  // 文件扩展名到 Monaco 语言映射
  const extensionToMonacoLanguage: Record<string, string> = {
    // JavaScript 系列
    js: "javascript",
    jsx: "javascript",
    ts: "typescript",
    tsx: "typescript",
    mjs: "javascript",
    cjs: "javascript",

    // Python
    py: "python",
    pyw: "python",

    // Rust
    rs: "rust",

    // Go
    go: "go",

    // Java/Kotlin
    java: "java",
    kt: "kotlin",
    kts: "kotlin",

    // C/C++
    c: "c",
    cpp: "cpp",
    cxx: "cpp",
    cc: "cpp",
    h: "c",
    hpp: "cpp",

    // PHP
    php: "php",

    // Ruby
    rb: "ruby",

    // Swift
    swift: "swift",

    // Shell
    sh: "shell",
    bash: "shell",
    zsh: "shell",
    fish: "shell",

    // Web
    html: "html",
    htm: "html",
    css: "css",
    scss: "scss",
    sass: "scss",
    less: "less",

    // 配置文件
    json: "json",
    xml: "xml",
    yaml: "yaml",
    yml: "yaml",
    toml: "ini",
    ini: "ini",
    conf: "ini",
    config: "ini",

    // 数据库
    sql: "sql",

    // 其他
    md: "markdown",
    txt: "plaintext",
    log: "plaintext",
    gitignore: "plaintext",
    dockerfile: "dockerfile",
  };
  return extensionToMonacoLanguage[ext] || "plaintext";
};
