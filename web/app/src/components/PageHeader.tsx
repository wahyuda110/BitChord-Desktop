/** The page title row (report §1, `.header-nav`), clearing the contextual Back button only when shown. */
export function PageHeader({ title }: { title: string }) {
  return (
    <div className="mx-(--body-gutter) pt-7 max-sm:pt-5 [[data-has-back]_&]:sm:pt-12">
      <h1 className="type-header-emphasized">{title}</h1>
    </div>
  );
}
