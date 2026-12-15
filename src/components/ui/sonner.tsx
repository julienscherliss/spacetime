import { useTheme } from "next-themes";
import { Toaster as Sonner, toast } from "sonner";

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme();

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      toastOptions={{
        classNames: {
          // Notices match the paper sheets: warm white, sans type, a quiet action.
          toast: "group toast paper-toast",
          title: "paper-toast-title",
          description: "paper-toast-description",
          actionButton: "paper-toast-action",
          cancelButton: "paper-toast-cancel",
        },
      }}
      {...props}
    />
  );
};

export { Toaster, toast };
