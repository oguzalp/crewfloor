-- #133: where a workflow step sits on the diagram; NULL keeps the computed layout.
ALTER TABLE workflow_steps ADD COLUMN canvas_x real, ADD COLUMN canvas_y real;
