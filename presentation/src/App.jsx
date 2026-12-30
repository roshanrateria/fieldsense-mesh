import { useEffect, useState } from 'react';
import SlideArchitecture from './slides/SlideArchitecture.jsx';
import SlideQuickstart from './slides/SlideQuickstart.jsx';
import SlideScorecard from './slides/SlideScorecard.jsx';

function readSlideFromLocation() {
  const raw = new URLSearchParams(window.location.search).get('slide');
  const slide = Number.parseInt(raw || '1', 10);
  return slide === 2 || slide === 3 ? slide : 1;
}

export default function App() {
  const [slide, setSlide] = useState(readSlideFromLocation);

  useEffect(() => {
    const onPopState = () => setSlide(readSlideFromLocation());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const fitStage = () => {
      const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
      const tx = (window.innerWidth - 1920 * scale) / 2;
      const ty = (window.innerHeight - 1080 * scale) / 2;
      const rootStyle = document.documentElement.style;
      rootStyle.setProperty('--stage-scale', String(scale));
      rootStyle.setProperty('--stage-tx', `${tx}px`);
      rootStyle.setProperty('--stage-ty', `${ty}px`);
    };
    fitStage();
    window.addEventListener('resize', fitStage);
    return () => window.removeEventListener('resize', fitStage);
  }, []);

  return (
    <div className="viewport">
      <div className="slide-frame" key={slide}>
        {slide === 1 && <SlideArchitecture />}
        {slide === 2 && <SlideQuickstart />}
        {slide === 3 && <SlideScorecard />}
      </div>
    </div>
  );
}
