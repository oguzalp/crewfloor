type Row = Record<string, any>;

// Ported from classic SkillChoices: library skills as checkboxes named skillIds.
export function SkillChoices({ skills, chosen = [] }: { skills: Row[]; chosen?: string[] }) {
  return (
    <fieldset className="skill-choices">
      <legend>Skills</legend>
      {skills.length ? (
        skills.map((s) => (
          <label key={s.id}>
            <input
              type="checkbox"
              name="skillIds"
              value={s.id}
              defaultChecked={chosen.includes(s.id)}
            />
            {s.slug}
            <span>v{s.revision}</span>
          </label>
        ))
      ) : (
        <p>No library skills yet. You can add them later.</p>
      )}
    </fieldset>
  );
}
