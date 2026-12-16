(class_declaration name: (type_identifier) @name) @class
(abstract_class_declaration name: (type_identifier) @name) @class
(interface_declaration name: (type_identifier) @name) @interface
(type_alias_declaration name: (type_identifier) @name) @type
(enum_declaration name: (identifier) @name) @type
(function_declaration name: (identifier) @name parameters: (formal_parameters) @params) @function
(method_definition name: (property_identifier) @name parameters: (formal_parameters) @params) @method
(variable_declarator name: (identifier) @name value: (arrow_function parameters: (formal_parameters) @params)) @function
(import_statement source: (string (string_fragment) @import))
(export_statement source: (string (string_fragment) @import))
(call_expression function: (identifier) @_f arguments: (arguments (string (string_fragment) @import)) (#eq? @_f "require"))
