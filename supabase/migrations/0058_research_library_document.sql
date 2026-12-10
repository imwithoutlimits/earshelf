-- Link each durable Wells research project to its first-class EarShelf library document.
alter table research_projects
  add column if not exists document_id uuid references documents(id) on delete set null;

create index if not exists research_projects_document_idx
  on research_projects(document_id)
  where document_id is not null;
