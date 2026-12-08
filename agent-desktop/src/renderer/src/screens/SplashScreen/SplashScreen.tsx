import { useEffect } from "react";
import splashBg from "../../assets/cubecloud-splash-bg.svg";
import BrandWordmark from "../../components/common/BrandWordmark";

interface SplashScreenProps {
  onFinished: () => void;
}

function SplashScreen({ onFinished }: SplashScreenProps): React.JSX.Element {
  useEffect(() => {
    onFinished();
  }, [onFinished]);

  return (
    <div className="splash-screen">
      <img className="splash-bg" src={splashBg} alt="" />
      <BrandWordmark className="splash-logo" tone="on-light" />
    </div>
  );
}

export default SplashScreen;
