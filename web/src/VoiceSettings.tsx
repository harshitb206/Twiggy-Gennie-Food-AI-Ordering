import type { Lang } from './voice';

/** Voice controls. Native inputs, so keyboard and screen-reader behaviour come with them. */
export function VoiceSettings({ handsFree, onHandsFree, lang, onLang }: { handsFree: boolean; onHandsFree: () => void; lang: Lang; onLang: (l: Lang) => void }) {
  return (
    <div className="voice-set">
      <label className="tog"><input type="checkbox" role="switch" checked={handsFree} onChange={onHandsFree} /> Hands-free: Genie talks back and listens</label>
      <div className="seg" role="radiogroup" aria-label="Language you speak">
        {([['en-IN', 'English'], ['hi-IN', 'हिन्दी']] as const).map(([v, label]) => (
          <label key={v} className={lang === v ? 'on' : ''}><input type="radio" name="voice-lang" checked={lang === v} onChange={() => onLang(v)} />{label}</label>
        ))}
      </div>
    </div>
  );
}
