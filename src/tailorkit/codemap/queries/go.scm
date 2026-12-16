(function_declaration name: (identifier) @name parameters: (parameter_list) @params) @function
(method_declaration name: (field_identifier) @name parameters: (parameter_list) @params) @method
(type_spec name: (type_identifier) @name type: (struct_type)) @class
(type_spec name: (type_identifier) @name type: (interface_type)) @interface
(import_spec path: (interpreted_string_literal) @import)
