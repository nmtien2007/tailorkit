(class_definition name: (identifier) @name) @class
(function_definition name: (identifier) @name parameters: (parameters) @params) @function
(import_statement name: (dotted_name) @import)
(import_statement name: (aliased_import name: (dotted_name) @import))
(import_from_statement module_name: (dotted_name) @import)
(import_from_statement module_name: (relative_import) @import)
(import_from_statement module_name: (_) @frommod name: (dotted_name) @fromname)
(import_from_statement module_name: (_) @frommod name: (aliased_import name: (dotted_name) @fromname))
