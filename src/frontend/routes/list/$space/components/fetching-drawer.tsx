import { Loader } from "lucide-react";
import { useEffect, useState } from "react";

export function FetchingDrawer() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setShow(true);
    }, 500);
    return () => clearTimeout(timer);
  }, []);

  if (!show) {
    return null;
  }

  return (
    <output
      aria-label="正在加载目录"
      className="flex items-center justify-center p-4 absolute inset-0 z-40 pointer-events-none"
    >
      <Loader className="size-8 animate-spin text-primary" />
    </output>
  );
}
