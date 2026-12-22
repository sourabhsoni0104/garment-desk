export const KIND_OPTIONS = [["fabric", "Fabric"], ["thread", "Thread"], ["trim", "Trim"], ["packing", "Packing"], ["finished", "Finished goods"]].map(([value, label]) => ({ value, label }));
export const UNIT_OPTIONS = [["m", "Metres"], ["kg", "Kilos"], ["pcs", "Pieces"], ["cone", "Cones"]].map(([value, label]) => ({ value, label }));
export const STAGE_OPTIONS = ["cutting", "stitching", "finishing", "packing"].map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }));
