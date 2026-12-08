import wordmarkOnDark from "../../assets/cubecloud-wordmark-on-dark.svg";
import wordmarkOnLight from "../../assets/cubecloud-wordmark-on-light.svg";
import { useTheme } from "../ThemeProvider";

interface BrandWordmarkProps {
  className?: string;
  /**
   * Force a tone regardless of the resolved theme. Use for surfaces whose
   * background does not follow the app theme (e.g. the warm splash backdrop).
   */
  tone?: "on-dark" | "on-light";
  alt?: string;
  style?: React.CSSProperties;
}

function BrandWordmark({
  className,
  tone,
  alt = "Cubecloud Foundry",
  style,
}: BrandWordmarkProps): React.JSX.Element {
  const { resolved } = useTheme();
  const effective = tone ?? (resolved === "light" ? "on-light" : "on-dark");
  const src = effective === "on-light" ? wordmarkOnLight : wordmarkOnDark;
  return <img src={src} alt={alt} className={className} style={style} />;
}

export default BrandWordmark;
